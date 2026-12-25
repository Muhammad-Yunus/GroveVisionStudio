#!/usr/bin/env python3
"""
Grove Vision Studio — Seeed-Studio/ModelAssistant (SSCMA) + PyTorch Pruning + Arm Ethos-U55 Vela Worker
Executed by server.ts inside Google Colab T4 GPU runtime (or local Linux host with SSCMA + Vela installed).
Outputs structured JSON lines on stdout for real-time SSE telemetry streaming.
"""
import argparse
import importlib.util
import json
import os
import re
import shutil
import subprocess
import sys
import traceback
from pathlib import Path


def emit(event_type: str, **payload):
    print(json.dumps({"event": event_type, **payload}), flush=True)


def build_subprocess_env() -> dict[str, str]:
    env = os.environ.copy()
    env["PYTHONUNBUFFERED"] = "1"
    env["PYTHONUTF8"] = "1"
    env["PYTHONIOENCODING"] = "utf-8"
    env["MPLBACKEND"] = "Agg"
    return env


def stream_subprocess(cmd: list[str], cwd: Path) -> tuple[int, list[str]]:
    """Run subprocess with real-time line-by-line log streaming so Colab/UI never stalls silently."""
    proc = subprocess.Popen(
        cmd,
        cwd=str(cwd),
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
        encoding="utf-8",
        errors="replace",
        bufsize=1,
        env=build_subprocess_env(),
    )
    lines: list[str] = []
    assert proc.stdout is not None
    for raw in proc.stdout:
        clean = raw.rstrip()
        if clean:
            lines.append(clean)
            emit("log", message=clean)
    rc = proc.wait()
    return rc, lines


def extract_error_summary(lines: list[str]) -> str:
    """Return the most informative error line from a failed subprocess output tail."""
    for line in reversed(lines):
        stripped = line.strip()
        if stripped and any(
            token in stripped
            for token in (
                "Error:",
                "Exception:",
                "ModuleNotFoundError:",
                "ImportError:",
                "RuntimeError:",
                "FileNotFoundError:",
                "AssertionError:",
                "ValueError:",
                "KeyError:",
                "TypeError:",
                "OSError:",
            )
        ):
            return stripped
    for line in reversed(lines):
        if line.strip():
            return line.strip()
    return ""


def normalize_and_measure_image(src_img: Path, dst_base: Path) -> tuple[str, int, int]:
    """Decode uploaded image with EXIF auto-orientation and convert to RGB JPEG/PNG so
    browser annotation coordinates, COCO JSON dimensions, and OpenCV training match 100%."""
    try:
        from PIL import Image, ImageOps  # type: ignore

        with Image.open(src_img) as im:
            im = ImageOps.exif_transpose(im)
            if im.mode != "RGB":
                im = im.convert("RGB")
            dst_img = dst_base.with_suffix(".jpg")
            im.save(dst_img, format="JPEG", quality=95)
            w, h = im.size
            if w <= 0 or h <= 0:
                raise ValueError(f"Invalid image dimensions ({w}x{h})")
            return dst_img.name, w, h
    except ImportError:
        ext = src_img.suffix or ".jpg"
        dst_img = dst_base.with_suffix(ext)
        shutil.copy2(src_img, dst_img)
        return dst_img.name, 240, 240


def prepare_coco_dataset(manifest_path: Path, work_dir: Path):
    """Export annotations as real COCO JSON (`train/_annotations.coco.json`, `val/_annotations.coco.json`)
    expected by Seeed-Studio/ModelAssistant (Swift-YOLO & FOMO)."""
    with open(manifest_path, "r", encoding="utf-8") as f:
        manifest = json.load(f)

    classes = manifest["classNames"]
    if not classes:
        raise RuntimeError("Dataset has no classNames defined.")
    samples = manifest["samples"]

    for split in ("train", "val"):
        (work_dir / split).mkdir(parents=True, exist_ok=True)

    # Keep all existing images, including 0-box negative/background samples (filter_empty_gt=False)
    valid_samples = []
    for s in samples:
        src_img = Path(s["localImagePath"])
        if src_img.exists():
            valid_samples.append(s)

    annotated_indices = [
        i for i, s in enumerate(valid_samples) if len(s.get("yoloAnnotations", [])) > 0
    ]
    if not annotated_indices:
        raise RuntimeError(
            "No annotated bounding boxes found in dataset. Annotate at least one sample before training."
        )

    # Ensure val split has at least 1 annotated sample when >= 2 annotated images exist
    has_val_annotated = any(
        valid_samples[i].get("split") == "val" for i in annotated_indices
    )
    if not has_val_annotated and len(annotated_indices) >= 2:
        val_count = max(1, round(len(annotated_indices) * 0.2))
        for idx in annotated_indices[-val_count:]:
            valid_samples[idx]["split"] = "val"

    negative_count = len(valid_samples) - len(annotated_indices)

    categories = [{"id": idx, "name": name, "supercategory": "object"} for idx, name in enumerate(classes)]
    coco_splits = {
        "train": {"images": [], "annotations": [], "categories": categories},
        "val": {"images": [], "annotations": [], "categories": categories},
    }

    ann_id = 1
    for img_id, sample in enumerate(valid_samples, start=1):
        split = "val" if sample.get("split") == "val" else "train"
        src_img = Path(sample["localImagePath"])
        dst_base = work_dir / split / f"sample_{img_id:05d}"
        try:
            file_name, img_w, img_h = normalize_and_measure_image(src_img, dst_base)
        except Exception as img_exc:
            raise RuntimeError(f"Corrupted or unreadable sample image '{src_img.name}': {img_exc}") from img_exc

        coco_splits[split]["images"].append(
            {
                "id": img_id,
                "file_name": file_name,
                "width": img_w,
                "height": img_h,
            }
        )

        for box in sample.get("yoloAnnotations", []):
            cx = max(0.0, min(1.0, float(box["x"])))
            cy = max(0.0, min(1.0, float(box["y"])))
            nw = max(0.001, min(1.0, float(box["w"])))
            nh = max(0.001, min(1.0, float(box["h"])))
            bw = max(1.0, nw * img_w)
            bh = max(1.0, nh * img_h)
            xmin = max(0.0, min(float(img_w - 1), cx * img_w - bw / 2.0))
            ymin = max(0.0, min(float(img_h - 1), cy * img_h - bh / 2.0))
            bw = max(1.0, min(bw, img_w - xmin))
            bh = max(1.0, min(bh, img_h - ymin))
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

    return classes, len(coco_splits["train"]["images"]), len(coco_splits["val"]["images"]), negative_count


def _disable_transform_recursive(node, target_substr: str):
    """Disable RandomFlip or Mosaic in pipeline definitions if disabled in UI."""
    if isinstance(node, list):
        for item in node:
            _disable_transform_recursive(item, target_substr)
    elif isinstance(node, dict):
        t_val = node.get("type")
        t_name = getattr(t_val, "__name__", str(t_val or ""))
        if target_substr in t_name:
            node["prob"] = 0.0
        for v in node.values():
            _disable_transform_recursive(v, target_substr)


def _relax_filter_cfg(ds_dict):
    if isinstance(ds_dict, dict):
        fc = ds_dict.get("filter_cfg")
        if isinstance(fc, dict) and "min_size" in fc:
            fc["min_size"] = 8


def write_derived_sscma_config(
    base_cfg: Path,
    sscma_dir: Path,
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
    """Create a self-contained ModelAssistant config in work_dir by cloning base_cfg,
    rewriting relative .._base_ imports to configs._base_, injecting dataset & training
    parameters BEFORE model/pipeline evaluation, and forcing valid DataLoader/Logger overrides."""
    derived_cfg = work_dir / "grove_vision_sscma_config.py"
    classes_tuple = tuple(classes)
    val_interval = max(1, min(10, epochs // 5))
    data_root_str = work_dir.resolve().as_posix().rstrip("/") + "/"
    effective_batch = max(1, min(batch_size, max(1, train_count)))

    try:
        import torch  # type: ignore

        has_cuda = bool(torch.cuda.is_available())
    except Exception:
        has_cuda = False

    has_tensorboard = importlib.util.find_spec("tensorboard") is not None
    workers = 2 if has_cuda else 0
    val_workers = 1 if has_cuda else 0
    persistent_workers = "True" if has_cuda else "False"

    raw = base_cfg.read_text(encoding="utf-8")
    # Fix relative base imports so derived_cfg works from work_dir with cwd=sscma_dir
    raw = raw.replace("from .._base_.", "from configs._base_.")

    override_block = f"""
# --- Grove Vision Studio Runtime Overrides ---
num_classes = {len(classes)}
data_root = {repr(data_root_str)}
train_ann = 'train/_annotations.coco.json'
train_data = 'train/'
val_ann = 'val/_annotations.coco.json'
val_data = 'val/'
metainfo = dict(classes={repr(classes_tuple)})
height = {imgsz}
width = {imgsz}
imgsz = ({imgsz}, {imgsz})
batch = {effective_batch}
workers = {workers}
val_batch = 1
val_workers = {val_workers}
persistent_workers = {persistent_workers}
lr = {lr}
epochs = {epochs}
val_interval = {val_interval}
save_interval = {val_interval}
max_keep_ckpts = 2
# ---------------------------------------------
"""

    marker = "# ================================END================================="
    if marker in raw:
        raw = raw.replace(marker, override_block + "\n" + marker, 1)
    else:
        raw = raw + "\n" + override_block

    # Append safe post-definition tweaks at bottom of config
    tail_block = f"""
# --- Post-definition runtime adjustments ---
if 'train_dataloader' in locals() and isinstance(train_dataloader, dict):
    train_dataloader['batch_size'] = {effective_batch}
    train_dataloader['num_workers'] = {workers}
    train_dataloader['persistent_workers'] = {persistent_workers}
    train_dataloader['pin_memory'] = {str(has_cuda)}
    train_dataloader['drop_last'] = False
    if isinstance(train_dataloader.get('dataset'), dict):
        train_dataloader['dataset']['metainfo'] = dict(classes={repr(classes_tuple)})
        if isinstance(train_dataloader['dataset'].get('filter_cfg'), dict):
            train_dataloader['dataset']['filter_cfg']['min_size'] = 4

if 'val_dataloader' in locals() and isinstance(val_dataloader, dict):
    val_dataloader['batch_size'] = 1
    val_dataloader['num_workers'] = {val_workers}
    val_dataloader['persistent_workers'] = {persistent_workers}
    val_dataloader['pin_memory'] = {str(has_cuda)}
    if isinstance(val_dataloader.get('dataset'), dict):
        val_dataloader['dataset']['metainfo'] = dict(classes={repr(classes_tuple)})
        if isinstance(val_dataloader['dataset'].get('filter_cfg'), dict):
            val_dataloader['dataset']['filter_cfg']['min_size'] = 4
        if isinstance(val_dataloader['dataset'].get('batch_shapes_cfg'), dict):
            val_dataloader['dataset']['batch_shapes_cfg']['batch_size'] = 1
            val_dataloader['dataset']['batch_shapes_cfg']['img_size'] = {imgsz}

test_dataloader = val_dataloader

if 'default_hooks' in locals() and isinstance(default_hooks, dict):
    default_hooks['logger'] = dict(type=LoggerHook, interval=1)
    default_hooks['checkpoint'] = dict(
        type=CheckpointHook, interval={val_interval}, save_best='auto', max_keep_ckpts=2
    )
    if isinstance(default_hooks.get('param_scheduler'), dict) and 'max_epochs' in default_hooks['param_scheduler']:
        default_hooks['param_scheduler']['max_epochs'] = {epochs}

if 'log_processor' in locals() and isinstance(log_processor, dict):
    log_processor['window_size'] = 1

if 'train_cfg' in locals() and isinstance(train_cfg, dict):
    train_cfg['by_epoch'] = True
    train_cfg['max_epochs'] = {epochs}
    train_cfg['val_interval'] = {val_interval}

def _gv_type_name(t):
    if isinstance(t, str):
        return t
    if isinstance(t, type):
        return t.__name__
    return f"{{repr(t)}} {{str(t)}}" if t is not None else ''

def _gv_patch_prob(seq, match_sub, new_prob):
    if not isinstance(seq, list):
        return
    for step in seq:
        if isinstance(step, dict):
            if match_sub in _gv_type_name(step.get('type')):
                step['prob'] = new_prob
            for v in step.values():
                if isinstance(v, list):
                    _gv_patch_prob(v, match_sub, new_prob)

def _gv_disable_mosaic_safely(seq, target_size, seen_ids):
    if not isinstance(seq, list) or id(seq) in seen_ids:
        return
    seen_ids.add(id(seq))
    insert_at = None
    has_letter_before_affine = False
    for idx, step in enumerate(seq):
        if not isinstance(step, dict):
            continue
        tname = _gv_type_name(step.get('type'))
        if 'Mosaic' in tname or 'MixUp' in tname:
            step['prob'] = 0.0
            if 'Mosaic' in tname and insert_at is None:
                insert_at = idx + 1
        elif 'LetterResize' in tname:
            has_letter_before_affine = True
        elif 'RandomAffine' in tname:
            step['border'] = (0, 0)
            if insert_at is None:
                insert_at = idx
    if not has_letter_before_affine and insert_at is not None:
        seq.insert(
            insert_at,
            dict(
                type='sscma.datasets.transforms.LetterResize',
                scale=(target_size, target_size),
                allow_scale_up=True,
                pad_val=dict(img=114),
            ),
        )
    elif not has_letter_before_affine and seq:
        # Fallback: resize right before PackDetInputs if neither Mosaic nor RandomAffine existed
        pack_idx = next(
            (i for i, s in enumerate(seq) if isinstance(s, dict) and 'PackDetInputs' in _gv_type_name(s.get('type'))),
            len(seq),
        )
        seq.insert(
            pack_idx,
            dict(
                type='sscma.datasets.transforms.LetterResize',
                scale=(target_size, target_size),
                allow_scale_up=True,
                pad_val=dict(img=114),
            ),
        )

_gv_ds_pipeline = (
    train_dataloader['dataset'].get('pipeline')
    if 'train_dataloader' in locals() and isinstance(train_dataloader, dict) and isinstance(train_dataloader.get('dataset'), dict)
    else None
)

if not {str(augment_flip)}:
    _gv_patch_prob(locals().get('train_pipeline'), 'RandomFlip', 0.0)
    if _gv_ds_pipeline is not None and _gv_ds_pipeline is not locals().get('train_pipeline'):
        _gv_patch_prob(_gv_ds_pipeline, 'RandomFlip', 0.0)
if not {str(augment_mosaic)}:
    _gv_seen = set()
    _gv_disable_mosaic_safely(locals().get('train_pipeline'), {imgsz}, _gv_seen)
    _gv_disable_mosaic_safely(_gv_ds_pipeline, {imgsz}, _gv_seen)
    del _gv_seen

del _gv_type_name, _gv_patch_prob, _gv_disable_mosaic_safely, _gv_ds_pipeline

if not {str(has_tensorboard)}:
    if 'vis_backends' in locals() and isinstance(vis_backends, list):
        vis_backends = [
            b for b in vis_backends
            if not (isinstance(b, dict) and 'Tensorboard' in str(b.get('type', '')))
        ]
        if 'visualizer' in locals() and isinstance(visualizer, dict):
            visualizer['vis_backends'] = vis_backends
"""
    raw = raw + tail_block
    derived_cfg.write_text(raw, encoding="utf-8")
    return derived_cfg


def _prune_conv2d_state_dict(state_dict: dict, sparsity: float) -> tuple[int, int]:
    import torch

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
    return zero_elems, total_elems


def apply_l1_weight_pruning(ckpt_path: Path, sparsity: float, out_path: Path) -> float:
    """Apply real PyTorch magnitude L1 pruning to 4D Conv2d weights in both state_dict
    and ema_state_dict (when EMAHook is active, e.g. Swift-YOLO) before recovery & INT8 export."""
    import torch

    sparsity = max(0.0, min(0.95, float(sparsity)))
    ckpt = torch.load(str(ckpt_path), map_location="cpu", weights_only=False)
    if isinstance(ckpt, dict) and "state_dict" in ckpt and isinstance(ckpt["state_dict"], dict):
        zero_elems, total_elems = _prune_conv2d_state_dict(ckpt["state_dict"], sparsity)
        if isinstance(ckpt.get("ema_state_dict"), dict):
            _prune_conv2d_state_dict(ckpt["ema_state_dict"], sparsity)
        torch.save(ckpt, str(out_path))
    elif isinstance(ckpt, dict):
        zero_elems, total_elems = _prune_conv2d_state_dict(ckpt, sparsity)
        torch.save(ckpt, str(out_path))
    else:
        raise RuntimeError(f"Unsupported checkpoint payload type in {ckpt_path.name}: {type(ckpt).__name__}")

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
    stage = "INIT"
    last_subprocess_lines: list[str] = []

    try:
        stage = "STAGE 1/5: COCO Dataset"
        emit("log", message=f"[{stage}] Exporting COCO JSON dataset in {work_dir}...")
        classes, train_count, val_count, negative_count = prepare_coco_dataset(Path(args.manifest), work_dir)
        neg_note = f", {negative_count} background/negative" if negative_count > 0 else ", 0 background/negative"
        emit(
            "log",
            message=f"[{stage}] Ready: {train_count} train / {val_count} val images{neg_note} · Classes ({len(classes)}): {', '.join(classes)}",
        )

        config_map = {
            "swift_yolo_tiny": "configs/swift_yolo/swift_yolo_tiny_1xb16_300e_coco.py",
            "swift_yolo_240": "configs/swift_yolo/swift_yolo_tiny_1xb16_300e_coco.py",
            "fomo_mobilenetv2": "configs/fomo/fomo_mobnetv2_0.35_x8_coco.py",
        }
        cfg_rel = config_map.get(args.arch, config_map["swift_yolo_tiny"])
        base_cfg = sscma_dir / cfg_rel

        if not sscma_dir.exists() or not base_cfg.exists():
            raise FileNotFoundError(
                f"ModelAssistant config not found at {base_cfg}. Run colab_setup.sh on Google Colab T4 runtime."
            )

        derived_cfg = write_derived_sscma_config(
            base_cfg=base_cfg,
            sscma_dir=sscma_dir,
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

        stage = "STAGE 2/5: ModelAssistant Train"
        emit(
            "log",
            message=f"[{stage}] Launching tools/train.py ({args.arch}, {args.epochs} epochs, {args.imgsz}x{args.imgsz}) using {sys.executable}...",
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
            encoding="utf-8",
            errors="replace",
            bufsize=1,
            env=build_subprocess_env(),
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
        train_tail: list[str] = []
        assert proc.stdout is not None
        for line in proc.stdout:
            clean = line.rstrip()
            if clean:
                train_tail.append(clean)
                if len(train_tail) > 150:
                    train_tail.pop(0)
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

        train_rc = proc.wait()
        if train_rc != 0:
            last_subprocess_lines = train_tail
            summary = extract_error_summary(train_tail)
            detail = f" Root cause: {summary}" if summary else ""
            raise RuntimeError(f"ModelAssistant tools/train.py exited with status {train_rc}.{detail}")

        checkpoints = (
            sorted(output_dir.glob("best_*.pth"), key=lambda p: p.stat().st_mtime)
            or sorted(output_dir.glob("epoch_*.pth"), key=lambda p: p.stat().st_mtime)
            or sorted(output_dir.glob("*.pth"), key=lambda p: p.stat().st_mtime)
        )
        if not checkpoints:
            raise RuntimeError("No PyTorch checkpoint (.pth) produced by ModelAssistant training.")
        ckpt_to_export = checkpoints[-1]

        if args.prune_sparsity > 0.0:
            stage = "STAGE 3/5: L1 Pruning & Recovery"
            emit(
                "log",
                message=f"[{stage}] Applying L1 Conv2d weight pruning ({round(args.prune_sparsity * 100)}% target sparsity) to {ckpt_to_export.name}...",
            )
            pruned_ckpt = output_dir / "best_pruned.pth"
            achieved_pct = apply_l1_weight_pruning(ckpt_to_export, args.prune_sparsity, pruned_ckpt)
            ckpt_to_export = pruned_ckpt
            emit("log", message=f"[{stage}] Conv2d pruning complete: {achieved_pct}% zero weights saved to {pruned_ckpt.name}")

            recovery_epochs = min(3, max(1, args.epochs // 10))
            recovery_lr = max(1e-5, args.lr * 0.1)
            recovery_dir = output_dir / "prune_recovery"
            recovery_dir.mkdir(exist_ok=True)
            emit(
                "log",
                message=f"[{stage}] Running {recovery_epochs}-epoch post-pruning fine-tune recovery (lr={recovery_lr:.5f})...",
            )
            rec_cmd = [
                sys.executable,
                str(sscma_dir / "tools" / "train.py"),
                str(derived_cfg),
                "--work-dir",
                str(recovery_dir),
                "--cfg-options",
                f"load_from={pruned_ckpt.as_posix()}",
                f"train_cfg.max_epochs={recovery_epochs}",
                "train_cfg.val_interval=1",
                "default_hooks.checkpoint.interval=1",
                f"optim_wrapper.optimizer.lr={recovery_lr}",
            ]
            rec_rc, _ = stream_subprocess(rec_cmd, sscma_dir)
            if rec_rc == 0:
                rec_ckpts = (
                    sorted(recovery_dir.glob("best_*.pth"), key=lambda p: p.stat().st_mtime)
                    or sorted(recovery_dir.glob("epoch_*.pth"), key=lambda p: p.stat().st_mtime)
                    or sorted(recovery_dir.glob("*.pth"), key=lambda p: p.stat().st_mtime)
                )
                if rec_ckpts:
                    recovered_re_pruned = output_dir / "best_pruned_recovered.pth"
                    re_pct = apply_l1_weight_pruning(rec_ckpts[-1], args.prune_sparsity, recovered_re_pruned)
                    ckpt_to_export = recovered_re_pruned
                    emit(
                        "log",
                        message=f"[{stage}] Recovery complete ({re_pct}% Conv2d sparsity preserved): {ckpt_to_export.name}",
                    )
            else:
                emit("log", message=f"[WARN] Recovery fine-tune exited {rec_rc}; exporting pruned checkpoint directly.")

        # Remove stale calibration cache in sscma_dir so current imgsz & dataset images are sampled cleanly
        calib_cache = sscma_dir / "calibration_image_sample_data_20x128x128x3_float32.npy"
        if calib_cache.exists():
            try:
                calib_cache.unlink()
            except Exception:
                pass

        if not args.int8:
            stage = "STAGE 4/5: ONNX & Float32 TFLite"
            emit("log", message=f"[{stage}] Running ModelAssistant tools/export.py (ONNX -> Float32 TFLite)...")
            exp_cmd = [
                sys.executable,
                str(sscma_dir / "tools" / "export.py"),
                str(derived_cfg),
                str(ckpt_to_export),
                "--format",
                "onnx",
                "--img-size",
                str(args.imgsz),
                str(args.imgsz),
                "--simplify",
                "--work-dir",
                str(output_dir),
            ]
            exp_rc, exp_lines = stream_subprocess(exp_cmd, sscma_dir)
            if exp_rc != 0:
                last_subprocess_lines = exp_lines[-150:]
                summary = extract_error_summary(last_subprocess_lines)
                detail = f" Root cause: {summary}" if summary else ""
                raise RuntimeError(f"ModelAssistant tools/export.py (--format onnx) failed with exit code {exp_rc}.{detail}")

            onnx_files = sorted(output_dir.glob("*.onnx"), key=lambda p: p.stat().st_mtime)
            if not onnx_files:
                raise RuntimeError("ModelAssistant tools/export.py produced no .onnx file.")
            onnx_path = onnx_files[-1]

            from onnx2tf import onnx2tf  # type: ignore

            onnx2tf.convert(
                str(onnx_path),
                output_folder_path=str(output_dir),
                batch_size=1,
                output_signaturedefs=True,
                verbosity="warn",
            )
            float32_tflites = [
                p for p in sorted(output_dir.rglob("*.tflite"), key=lambda p: p.stat().st_mtime)
                if "float32" in p.name and "_vela" not in p.name
            ]
            tflites = float32_tflites or [
                p for p in sorted(output_dir.rglob("*.tflite"), key=lambda p: p.stat().st_mtime)
                if "_vela" not in p.name and "int8" not in p.name
            ]
            if not tflites:
                raise RuntimeError("Float32 TFLite conversion produced no .tflite file.")
            final_model = tflites[-1]
            size_kb = round(final_model.stat().st_size / 1024, 1)
            emit(
                "log",
                message="[WARN] INT8 quantization disabled; skipping Arm Ethos-U55 Vela compiler (NPU requires INT8 ops). Returning float32 .tflite.",
            )
            emit(
                "completed",
                velaTflitePath=str(final_model),
                sramKb=None,
                latencyMs=None,
                modelSizeKb=size_kb,
                velaOptimized=False,
            )
            return

        stage = "STAGE 4-5/5: INT8 TFLite & Ethos-U55 Vela"
        emit("status", status="compiling_vela")
        emit(
            "log",
            message=f"[{stage}] Running ModelAssistant tools/export.py --format vela (ONNX -> INT8 TFLite -> Himax HX6538 Ethos-U55)...",
        )
        export_cmd = [
            sys.executable,
            str(sscma_dir / "tools" / "export.py"),
            str(derived_cfg),
            str(ckpt_to_export),
            "--format",
            "vela",
            "--img-size",
            str(args.imgsz),
            str(args.imgsz),
            "--image_path",
            str(work_dir / "train"),
            "--simplify",
            "--work-dir",
            str(output_dir),
        ]
        exp_rc, exp_lines = stream_subprocess(export_cmd, sscma_dir)
        if calib_cache.exists():
            try:
                calib_cache.unlink()
            except Exception:
                pass
        combined_out = "\n".join(exp_lines)
        if exp_rc != 0:
            last_subprocess_lines = exp_lines[-150:]
            summary = extract_error_summary(last_subprocess_lines)
            detail = f" Root cause: {summary}" if summary else ""
            raise RuntimeError(f"ModelAssistant tools/export.py (--format vela) failed with exit code {exp_rc}.{detail}")

        sram_kb = None
        sram_match = re.search(r"Total SRAM used\s+([0-9.]+)\s*KiB", combined_out, re.IGNORECASE)
        if sram_match:
            sram_kb = round(float(sram_match.group(1)), 1)

        latency_ms = None
        lat_match = re.search(
            r"(?:Batch\s+|Total\s+)?Inference\s+time\s+([0-9.]+)\s*ms|Network\s+latency\s+([0-9.]+)\s*ms",
            combined_out,
            re.IGNORECASE,
        )
        if lat_match:
            latency_ms = round(float(lat_match.group(1) or lat_match.group(2)), 2)
        else:
            fps_match = re.search(r"([0-9.]+)\s*inferences/s", combined_out, re.IGNORECASE)
            if fps_match and float(fps_match.group(1)) > 0:
                latency_ms = round(1000.0 / float(fps_match.group(1)), 2)

        # tools/export.py writes *_int8_vela.tflite next to checkpoint (output_dir or recovery_dir)
        vela_tflites = sorted(output_dir.rglob("*_vela.tflite"), key=lambda p: p.stat().st_mtime)
        if not vela_tflites:
            raise RuntimeError("Ethos-U Vela compiler did not emit a *_vela.tflite binary.")
        final_model = vela_tflites[-1]
        size_kb = round(final_model.stat().st_size / 1024, 1)

        emit(
            "log",
            message=f"[{stage}] Verified artifact: {final_model.name} ({size_kb} KB, SRAM={sram_kb} KB, Latency={latency_ms} ms)",
        )
        emit(
            "completed",
            velaTflitePath=str(final_model),
            sramKb=sram_kb,
            latencyMs=latency_ms,
            modelSizeKb=size_kb,
            velaOptimized=True,
        )
    except SystemExit:
        raise
    except Exception as exc:
        tb = traceback.format_exc()
        trace_file = work_dir / "error_trace.log"
        trace_sections = [f"[{stage}] {exc}", "", tb]
        if last_subprocess_lines:
            trace_sections.extend(
                [
                    "--- Subprocess Output Tail (last lines) ---",
                    "\n".join(last_subprocess_lines),
                ]
            )
        try:
            trace_file.write_text("\n".join(trace_sections), encoding="utf-8")
        except Exception:
            pass
        for tb_line in tb.splitlines():
            if tb_line.strip():
                emit("log", message=tb_line)
        emit("error", message=f"[{stage}] {type(exc).__name__}: {exc} (trace saved to {trace_file})")
        sys.exit(1)


if __name__ == "__main__":
    main()

