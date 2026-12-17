#!/usr/bin/env python3
"""
Grove Vision Studio — Seeed-Studio/ModelAssistant (SSCMA) + PyTorch Pruning + Arm Ethos-U55 Vela Worker
Executed by server.ts inside Google Colab T4 GPU runtime (or local Linux host with SSCMA + Vela installed).
Outputs structured JSON lines on stdout for real-time SSE telemetry streaming.
"""
import argparse
import json
import os
import re
import shutil
import subprocess
import sys
from pathlib import Path


def emit(event_type: str, **payload):
    print(json.dumps({"event": event_type, **payload}), flush=True)


def get_image_size(img_path: Path) -> tuple[int, int]:
    try:
        from PIL import Image  # type: ignore

        with Image.open(img_path) as im:
            return im.size
    except Exception:
        return (240, 240)


def prepare_coco_dataset(manifest_path: Path, work_dir: Path):
    """Export annotations as real COCO JSON (`train/_annotations.coco.json`, `val/_annotations.coco.json`)
    expected by Seeed-Studio/ModelAssistant (Swift-YOLO & FOMO)."""
    with open(manifest_path, "r", encoding="utf-8") as f:
        manifest = json.load(f)

    classes = manifest["classNames"]
    samples = manifest["samples"]

    for split in ("train", "val"):
        (work_dir / split).mkdir(parents=True, exist_ok=True)

    # Filter samples that exist and have at least 1 annotation box
    valid_samples = []
    for s in samples:
        src_img = Path(s["localImagePath"])
        boxes = s.get("yoloAnnotations", [])
        if src_img.exists() and len(boxes) > 0:
            valid_samples.append(s)

    if not valid_samples:
        raise RuntimeError(
            "No annotated bounding boxes found in dataset. Annotate at least one sample before training."
        )

    # Ensure both train and val splits have at least 1 sample
    has_val = any(s.get("split") == "val" for s in valid_samples)
    if not has_val and len(valid_samples) >= 2:
        val_count = max(1, round(len(valid_samples) * 0.2))
        for i in range(len(valid_samples) - val_count, len(valid_samples)):
            valid_samples[i]["split"] = "val"

    categories = [{"id": idx, "name": name, "supercategory": "object"} for idx, name in enumerate(classes)]
    coco_splits = {
        "train": {"images": [], "annotations": [], "categories": categories},
        "val": {"images": [], "annotations": [], "categories": categories},
    }

    ann_id = 1
    for img_id, sample in enumerate(valid_samples, start=1):
        split = "val" if sample.get("split") == "val" else "train"
        src_img = Path(sample["localImagePath"])
        ext = src_img.suffix or ".jpg"
        file_name = f"sample_{img_id:05d}{ext}"
        dst_img = work_dir / split / file_name
        shutil.copy2(src_img, dst_img)

        img_w, img_h = get_image_size(dst_img)
        coco_splits[split]["images"].append(
            {
                "id": img_id,
                "file_name": file_name,
                "width": img_w,
                "height": img_h,
            }
        )

        for box in sample.get("yoloAnnotations", []):
            bw = max(1.0, float(box["w"]) * img_w)
            bh = max(1.0, float(box["h"]) * img_h)
            xmin = max(0.0, float(box["x"]) * img_w - bw / 2.0)
            ymin = max(0.0, float(box["y"]) * img_h - bh / 2.0)
            cls_id = int(box["classId"])
            if cls_id < 0 or cls_id >= len(classes):
                cls_id = 0
            coco_splits[split]["annotations"].append(
                {
                    "id": ann_id,
                    "image_id": img_id,
                    "category_id": cls_id,
                    "bbox": [round(xmin, 2), round(ymin, 2), round(bw, 2), round(bh, 2)],
                    "area": round(bw * bh, 2),
                    "iscrowd": 0,
                }
            )
            ann_id += 1

    # If still only 1 annotated sample overall, mirror into val so MMEngine val_dataloader runs
    if len(coco_splits["val"]["images"]) == 0 and len(coco_splits["train"]["images"]) > 0:
        first_img = coco_splits["train"]["images"][0]
        shutil.copy2(work_dir / "train" / first_img["file_name"], work_dir / "val" / first_img["file_name"])
        coco_splits["val"]["images"].append(first_img)
        coco_splits["val"]["annotations"] = [
            a for a in coco_splits["train"]["annotations"] if a["image_id"] == first_img["id"]
        ]

    for split in ("train", "val"):
        ann_path = work_dir / split / "_annotations.coco.json"
        ann_path.write_text(json.dumps(coco_splits[split], indent=2), encoding="utf-8")

    return classes, len(coco_splits["train"]["images"]), len(coco_splits["val"]["images"])


def _patch_pipeline_transforms(
    node,
    imgsz: int,
    augment_flip: bool,
    augment_mosaic: bool,
):
    """Recursively update Resize/Mosaic/Pad/RandomFlip transforms inside MMEngine pipelines."""
    if isinstance(node, list):
        return [_patch_pipeline_transforms(item, imgsz, augment_flip, augment_mosaic) for item in node]
    if isinstance(node, dict):
        patched = {
            k: _patch_pipeline_transforms(v, imgsz, augment_flip, augment_mosaic)
            for k, v in node.items()
        }
        t_type = str(patched.get("type", ""))
        if t_type in ("Resize", "YOLOv5KeepRatioResize", "LetterResize"):
            if "scale" in patched:
                patched["scale"] = (imgsz, imgsz)
        elif t_type == "Pad":
            if "size" in patched:
                patched["size"] = (imgsz, imgsz)
        elif "Mosaic" in t_type:
            if "img_scale" in patched:
                patched["img_scale"] = (imgsz, imgsz)
            if not augment_mosaic:
                patched["prob"] = 0.0
        elif "RandomAffine" in t_type:
            if "border" in patched:
                patched["border"] = (-imgsz // 2, -imgsz // 2)
        elif "RandomFlip" in t_type and not augment_flip:
            patched["prob"] = 0.0
        return patched
    return node


def write_derived_sscma_config(
    base_cfg: Path,
    work_dir: Path,
    classes: list[str],
    arch: str,
    epochs: int,
    batch_size: int,
    imgsz: int,
    lr: float,
    train_count: int = 1,
    augment_flip: bool = True,
    augment_mosaic: bool = True,
) -> Path:
    """Write a derived MMEngine config inheriting or resolving the ModelAssistant base config
    so resolution, classes, pipelines, evaluator, and hyperparameters match the UI settings."""
    derived_cfg = work_dir / "grove_vision_sscma_config.py"
    classes_tuple = tuple(classes)
    val_interval = max(1, min(10, epochs // 5))
    data_root_str = str(work_dir.resolve()).rstrip("/") + "/"

    # When mmengine is installed (Colab/SSCMA worker), load & patch the resolved config directly
    # so inherited pipelines (img_scale/Resize/Pad/Mosaic/FomoMetric) always reflect actual settings.
    try:
        from mmengine.config import Config  # type: ignore

        cfg = Config.fromfile(str(base_cfg.resolve()))
        cfg.data_root = data_root_str
        cfg.num_classes = len(classes)
        cfg.epochs = epochs
        cfg.height = imgsz
        cfg.width = imgsz
        cfg.img_scale = (imgsz, imgsz)
        cfg.imgsz = (imgsz, imgsz)

        if hasattr(cfg, "model") and isinstance(cfg.model, dict):
            if "bbox_head" in cfg.model and isinstance(cfg.model["bbox_head"], dict):
                if "head_module" in cfg.model["bbox_head"]:
                    cfg.model["bbox_head"]["head_module"]["num_classes"] = len(classes)
                else:
                    cfg.model["bbox_head"]["num_classes"] = len(classes)
            elif "head" in cfg.model and isinstance(cfg.model["head"], dict):
                cfg.model["head"]["num_classes"] = len(classes)

        for pipe_name in ("train_pipeline", "val_pipeline", "test_pipeline", "train_pipeline_stage2"):
            if pipe_name in cfg:
                cfg[pipe_name] = _patch_pipeline_transforms(
                    cfg[pipe_name], imgsz, augment_flip, augment_mosaic
                )

        effective_batch = max(1, min(batch_size, max(1, train_count)))
        if "train_dataloader" in cfg:
            cfg.train_dataloader["batch_size"] = effective_batch
            cfg.train_dataloader["drop_last"] = False
            if "num_workers" in cfg.train_dataloader:
                cfg.train_dataloader["num_workers"] = min(2, int(cfg.train_dataloader.get("num_workers", 2)))
            ds = cfg.train_dataloader.get("dataset", {})
            ds["data_root"] = data_root_str
            ds["ann_file"] = "train/_annotations.coco.json"
            ds["data_prefix"] = dict(img="train/")
            ds["metainfo"] = dict(classes=classes_tuple)
            if "pipeline" in ds:
                ds["pipeline"] = _patch_pipeline_transforms(
                    ds["pipeline"], imgsz, augment_flip, augment_mosaic
                )

        if "val_dataloader" in cfg:
            cfg.val_dataloader["batch_size"] = 1
            if "num_workers" in cfg.val_dataloader:
                cfg.val_dataloader["num_workers"] = min(2, int(cfg.val_dataloader.get("num_workers", 2)))
            ds = cfg.val_dataloader.get("dataset", {})
            ds["data_root"] = data_root_str
            ds["ann_file"] = "val/_annotations.coco.json"
            ds["data_prefix"] = dict(img="val/")
            ds["metainfo"] = dict(classes=classes_tuple)
            if "pipeline" in ds:
                ds["pipeline"] = _patch_pipeline_transforms(
                    ds["pipeline"], imgsz, augment_flip, augment_mosaic
                )

        if "test_dataloader" in cfg:
            cfg.test_dataloader = cfg.val_dataloader

        for eval_key in ("val_evaluator", "test_evaluator"):
            if eval_key in cfg and isinstance(cfg[eval_key], dict):
                ev_type = str(cfg[eval_key].get("type", ""))
                if "ann_file" in cfg[eval_key] or ("CocoMetric" in ev_type and arch != "fomo_mobilenetv2"):
                    cfg[eval_key]["ann_file"] = data_root_str + "val/_annotations.coco.json"

        if "optim_wrapper" in cfg and isinstance(cfg.optim_wrapper, dict):
            if "optimizer" in cfg.optim_wrapper and isinstance(cfg.optim_wrapper["optimizer"], dict):
                cfg.optim_wrapper["optimizer"]["lr"] = lr

        if "train_cfg" in cfg and isinstance(cfg.train_cfg, dict):
            cfg.train_cfg["by_epoch"] = True
            cfg.train_cfg["max_epochs"] = epochs
            cfg.train_cfg["val_interval"] = val_interval

        cfg.dump(str(derived_cfg))
        return derived_cfg
    except Exception:
        pass

    # Fallback _base_ inheritance template (e.g., dry-run verification without mmengine installed)
    if arch == "fomo_mobilenetv2":
        head_override = f"model = dict(head=dict(num_classes={len(classes)}))\n"
        eval_override = "# FomoMetric reads dataset from val_dataloader; do not pass ann_file\n"
    else:
        head_override = f"model = dict(bbox_head=dict(head_module=dict(num_classes={len(classes)})))\n"
        eval_override = (
            "val_evaluator = dict(ann_file=data_root + 'val/_annotations.coco.json')\n"
            "test_evaluator = val_evaluator\n\n"
        )

    cfg_text = (
        f"_base_ = ['{base_cfg.resolve()}']\n\n"
        f"data_root = '{data_root_str}'\n"
        f"num_classes = {len(classes)}\n"
        f"epochs = {epochs}\n"
        f"height = {imgsz}\n"
        f"width = {imgsz}\n"
        f"img_scale = ({imgsz}, {imgsz})\n"
        f"imgsz = ({imgsz}, {imgsz})\n\n"
        + head_override
        + f"train_dataloader = dict(\n"
        f"    batch_size={max(1, min(batch_size, max(1, train_count)))},\n"
        f"    drop_last=False,\n"
        f"    dataset=dict(\n"
        f"        data_root=data_root,\n"
        f"        ann_file='train/_annotations.coco.json',\n"
        f"        data_prefix=dict(img='train/'),\n"
        f"        metainfo=dict(classes={repr(classes_tuple)}),\n"
        f"    ),\n"
        f")\n\n"
        f"val_dataloader = dict(\n"
        f"    batch_size=1,\n"
        f"    dataset=dict(\n"
        f"        data_root=data_root,\n"
        f"        ann_file='val/_annotations.coco.json',\n"
        f"        data_prefix=dict(img='val/'),\n"
        f"        metainfo=dict(classes={repr(classes_tuple)}),\n"
        f"    ),\n"
        f")\n\n"
        f"test_dataloader = val_dataloader\n"
        + eval_override
        + f"optim_wrapper = dict(optimizer=dict(lr={lr}))\n"
        f"train_cfg = dict(by_epoch=True, max_epochs={epochs}, val_interval={val_interval})\n"
    )
    derived_cfg.write_text(cfg_text, encoding="utf-8")
    return derived_cfg


def apply_l1_weight_pruning(ckpt_path: Path, sparsity: float, out_path: Path) -> float:
    """Apply real PyTorch magnitude L1 pruning to 4D Conv2d weights in the trained checkpoint
    before post-pruning fine-tune recovery & INT8 TFLite export."""
    import torch

    ckpt = torch.load(str(ckpt_path), map_location="cpu", weights_only=False)
    state_dict = ckpt.get("state_dict", ckpt) if isinstance(ckpt, dict) else ckpt

    total_elems = 0
    zero_elems = 0
    for key, tensor in state_dict.items():
        if isinstance(tensor, torch.Tensor) and tensor.ndim == 4 and tensor.is_floating_point():
            flat = tensor.abs().view(-1)
            k = int(round(sparsity * flat.numel()))
            if 0 < k < flat.numel():
                thresh = torch.kthvalue(flat, k).values
                mask = (tensor.abs() > thresh).to(tensor.dtype)
                pruned = tensor * mask
                state_dict[key] = pruned
                zero_elems += int((pruned == 0).sum().item())
            total_elems += tensor.numel()

    if isinstance(ckpt, dict) and "state_dict" in ckpt:
        ckpt["state_dict"] = state_dict
        torch.save(ckpt, str(out_path))
    else:
        torch.save(state_dict, str(out_path))

    return round((zero_elems / total_elems) * 100.0, 2) if total_elems > 0 else 0.0


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--manifest", required=True)
    parser.add_argument("--work-dir", required=True)
    parser.add_argument("--sscma-dir", default=os.environ.get("SSCMA_DIR", "/content/ModelAssistant"))
    parser.add_argument("--arch", default="swift_yolo_tiny")
    parser.add_argument("--epochs", type=int, default=50)
    parser.add_argument("--batch-size", type=int, default=16)
    parser.add_argument("--imgsz", type=int, default=192)
    parser.add_argument("--lr", type=float, default=0.01)
    parser.add_argument("--prune-sparsity", type=float, default=0.0)
    parser.add_argument("--int8", action="store_true", default=False)
    parser.add_argument("--no-augment-flip", action="store_true", default=False)
    parser.add_argument("--no-augment-mosaic", action="store_true", default=False)
    args = parser.parse_args()

    work_dir = Path(args.work_dir).resolve()
    sscma_dir = Path(args.sscma_dir).resolve()
    output_dir = work_dir / "output"
    output_dir.mkdir(parents=True, exist_ok=True)

    emit("log", message=f"[INFO] Exporting COCO JSON dataset in {work_dir}...")
    try:
        classes, train_count, val_count = prepare_coco_dataset(Path(args.manifest), work_dir)
    except Exception as exc:
        emit("error", message=str(exc))
        sys.exit(2)

    emit(
        "log",
        message=f"[INFO] COCO JSON ready: {train_count} train / {val_count} val images · Classes ({len(classes)}): {', '.join(classes)}",
    )

    config_map = {
        "swift_yolo_tiny": "configs/swift_yolo/swift_yolo_tiny_1xb16_300e_coco.py",
        "swift_yolo_240": "configs/swift_yolo/swift_yolo_s_1xb16_300e_coco.py",
        "fomo_mobilenetv2": "configs/fomo/fomo_mobnetv2_0.35_x8_abl_coco.py",
    }
    cfg_rel = config_map.get(args.arch, config_map["swift_yolo_tiny"])
    base_cfg = sscma_dir / cfg_rel

    if not sscma_dir.exists() or not base_cfg.exists():
        emit(
            "error",
            message=f"ModelAssistant config not found at {base_cfg}. Run colab_setup.sh on Google Colab T4 runtime.",
        )
        sys.exit(2)

    derived_cfg = write_derived_sscma_config(
        base_cfg=base_cfg,
        work_dir=work_dir,
        classes=classes,
        arch=args.arch,
        epochs=args.epochs,
        batch_size=args.batch_size,
        imgsz=args.imgsz,
        lr=args.lr,
        train_count=train_count,
        augment_flip=not args.no_augment_flip,
        augment_mosaic=not args.no_augment_mosaic,
    )

    emit(
        "log",
        message=f"[INFO] Launching ModelAssistant tools/train.py ({args.arch}, {args.epochs} epochs, {args.imgsz}x{args.imgsz})...",
    )
    train_cmd = [
        sys.executable,
        str(sscma_dir / "tools" / "train.py"),
        str(derived_cfg),
        "--work-dir",
        str(output_dir),
    ]

    proc = subprocess.Popen(
        train_cmd,
        cwd=str(sscma_dir),
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
        bufsize=1,
    )

    epoch_re = re.compile(r"Epoch\((?:train|val)\)\s*\[(\d+)\]")
    loss_re = re.compile(r"(?:^|\s)loss:\s*([0-9.]+)")
    box_loss_re = re.compile(r"loss_bbox:\s*([0-9.]+)")
    cls_loss_re = re.compile(r"loss_cls:\s*([0-9.]+)")
    map50_re = re.compile(
        r"(?:coco/)?bbox_mAP_50:\s*([0-9.]+)|(?:^|\s)(?:fomo/|FOMO/)?(?:F1|f1|precision|top1/acc):\s*([0-9.]+)"
    )
    map_re = re.compile(r"(?:coco/)?bbox_mAP:\s*([0-9.]+)")

    current_epoch = 0
    for line in proc.stdout:
        clean = line.rstrip()
        emit("log", message=clean)
        m_ep = epoch_re.search(clean)
        m_loss = loss_re.search(clean)
        m_box = box_loss_re.search(clean)
        m_cls = cls_loss_re.search(clean)
        m_map50 = map50_re.search(clean)
        m_map = map_re.search(clean)
        if m_ep or m_loss or m_map50:
            if m_ep:
                current_epoch = int(m_ep.group(1))
            parsed_map50 = None
            if m_map50:
                raw_score = float(m_map50.group(1) or m_map50.group(2))
                parsed_map50 = round(raw_score / 100.0, 4) if raw_score > 1.0 else raw_score
            emit(
                "metric",
                epoch=current_epoch,
                loss=float(m_loss.group(1)) if m_loss else None,
                boxLoss=float(m_box.group(1)) if m_box else None,
                clsLoss=float(m_cls.group(1)) if m_cls else None,
                map50=parsed_map50,
                map5095=float(m_map.group(1)) if m_map else None,
            )

    if proc.wait() != 0:
        emit("error", message="ModelAssistant tools/train.py exited with non-zero status.")
        sys.exit(1)

    checkpoints = (
        sorted(output_dir.glob("best_*.pth"))
        or sorted(output_dir.glob("epoch_*.pth"))
        or sorted(output_dir.glob("*.pth"))
    )
    if not checkpoints:
        emit("error", message="No PyTorch checkpoint (.pth) produced by ModelAssistant training.")
        sys.exit(1)
    ckpt_to_export = checkpoints[-1]

    if args.prune_sparsity > 0.0:
        emit(
            "log",
            message=f"[INFO] Applying L1 Conv2d weight pruning ({round(args.prune_sparsity * 100)}% target sparsity) to {ckpt_to_export.name}...",
        )
        pruned_ckpt = output_dir / "best_pruned.pth"
        achieved_pct = apply_l1_weight_pruning(ckpt_to_export, args.prune_sparsity, pruned_ckpt)
        ckpt_to_export = pruned_ckpt
        emit("log", message=f"[INFO] Conv2d pruning complete: {achieved_pct}% zero weights saved to {pruned_ckpt.name}")

        recovery_epochs = min(3, max(1, args.epochs // 10))
        recovery_lr = max(1e-5, args.lr * 0.1)
        recovery_dir = output_dir / "prune_recovery"
        recovery_dir.mkdir(exist_ok=True)
        emit(
            "log",
            message=f"[INFO] Running {recovery_epochs}-epoch post-pruning fine-tune recovery (lr={recovery_lr:.5f})...",
        )
        rec_cmd = [
            sys.executable,
            str(sscma_dir / "tools" / "train.py"),
            str(derived_cfg),
            "--work-dir",
            str(recovery_dir),
            "--cfg-options",
            f"load_from={pruned_ckpt}",
            f"train_cfg.max_epochs={recovery_epochs}",
            "train_cfg.val_interval=1",
            f"optim_wrapper.optimizer.lr={recovery_lr}",
        ]
        rec_proc = subprocess.run(rec_cmd, cwd=str(sscma_dir), capture_output=True, text=True)
        for line in (rec_proc.stdout + "\n" + rec_proc.stderr).splitlines():
            if line.strip():
                emit("log", message=line.strip())
        if rec_proc.returncode == 0:
            rec_ckpts = (
                sorted(recovery_dir.glob("best_*.pth"))
                or sorted(recovery_dir.glob("epoch_*.pth"))
                or sorted(recovery_dir.glob("*.pth"))
            )
            if rec_ckpts:
                recovered_re_pruned = output_dir / "best_pruned_recovered.pth"
                re_pct = apply_l1_weight_pruning(rec_ckpts[-1], args.prune_sparsity, recovered_re_pruned)
                ckpt_to_export = recovered_re_pruned
                emit(
                    "log",
                    message=f"[INFO] Post-pruning recovery complete ({re_pct}% Conv2d sparsity preserved): {ckpt_to_export.name}",
                )
        else:
            emit("log", message="[WARN] Recovery fine-tune exited non-zero; exporting pruned checkpoint directly.")

    precision = "int8" if args.int8 else "float32"
    emit("log", message=f"[INFO] Running ModelAssistant tools/export.py ({precision} TFLite quantization)...")
    export_cmd = [
        sys.executable,
        str(sscma_dir / "tools" / "export.py"),
        str(derived_cfg),
        str(ckpt_to_export),
        "--targets",
        "tflite",
        "--precisions",
        precision,
        "--work-dir",
        str(output_dir),
    ]
    exp_proc = subprocess.run(export_cmd, cwd=str(sscma_dir), capture_output=True, text=True)
    for line in (exp_proc.stdout + "\n" + exp_proc.stderr).splitlines():
        if line.strip():
            emit("log", message=line.strip())
    if exp_proc.returncode != 0:
        emit("error", message=f"ModelAssistant tools/export.py failed (exit {exp_proc.returncode}).")
        sys.exit(1)

    tflite_files = (
        sorted(output_dir.glob(f"*{precision}*.tflite"))
        or sorted(output_dir.glob("*int8*.tflite"))
        or sorted(output_dir.glob("*.tflite"))
    )
    if not tflite_files:
        emit("error", message="ModelAssistant tools/export.py produced no .tflite artifact.")
        sys.exit(1)
    exported_tflite = tflite_files[-1]

    if not args.int8:
        size_kb = round(exported_tflite.stat().st_size / 1024, 1)
        emit(
            "log",
            message="[WARN] INT8 quantization disabled; skipping Arm Ethos-U55 Vela compiler (NPU requires INT8 ops). Returning float32 .tflite.",
        )
        emit(
            "completed",
            velaTflitePath=str(exported_tflite),
            sramKb=None,
            latencyMs=None,
            modelSizeKb=size_kb,
            velaOptimized=False,
        )
        return

    emit("status", status="compiling_vela")
    emit(
        "log",
        message=f"[INFO] Compiling for Himax HX6538 NPU: vela --accelerator-config ethos-u55-64 --optimise Performance {exported_tflite.name}",
    )
    vela_out = output_dir / "vela_out"
    vela_out.mkdir(exist_ok=True)
    vela_res = subprocess.run(
        [
            "vela",
            "--accelerator-config",
            "ethos-u55-64",
            "--optimise",
            "Performance",
            "--output-dir",
            str(vela_out),
            str(exported_tflite),
        ],
        capture_output=True,
        text=True,
    )
    for vline in (vela_res.stdout + "\n" + vela_res.stderr).splitlines():
        if vline.strip():
            emit("log", message=vline.strip())
    if vela_res.returncode != 0:
        emit("error", message=f"Ethos-U Vela compiler failed (exit {vela_res.returncode}).")
        sys.exit(1)

    sram_kb = None
    sram_match = re.search(r"Total SRAM used\s+([0-9.]+)\s*KiB", vela_res.stdout, re.IGNORECASE)
    if sram_match:
        sram_kb = round(float(sram_match.group(1)), 1)

    latency_ms = None
    lat_match = re.search(r"(?:Batch\s+|Total\s+)?Inference\s+time\s+([0-9.]+)\s*ms", vela_res.stdout, re.IGNORECASE)
    if lat_match:
        latency_ms = round(float(lat_match.group(1)), 2)

    vela_tflites = sorted(vela_out.glob("*_vela.tflite"))
    if not vela_tflites:
        emit("error", message="Vela compiler did not emit a *_vela.tflite binary.")
        sys.exit(1)
    final_model = vela_tflites[-1]
    size_kb = round(final_model.stat().st_size / 1024, 1)

    emit(
        "completed",
        velaTflitePath=str(final_model),
        sramKb=sram_kb,
        latencyMs=latency_ms,
        modelSizeKb=size_kb,
        velaOptimized=True,
    )


if __name__ == "__main__":
    main()
