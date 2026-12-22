import JSZip from 'jszip';
import type { YoloBox } from '../types/studio';

export interface ParsedImportItem {
  fileName: string;
  relativePath: string;
  split: 'train' | 'val';
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
  zipEntry: JSZip.JSZipObject;
  annotations: YoloBox[];
}

export interface ParsedDatasetImport {
  format: 'coco' | 'yolo' | 'images_only';
  items: ParsedImportItem[];
  classNamesToAdd: string[];
  finalClassNames: string[];
  totalBoxes: number;
  backgroundImages: number;
  unmatchedLabelFiles: number;
  convertedPolygons: number;
  warnings: string[];
}

const IMAGE_EXT_RE = /\.(jpe?g|png|webp)$/i;

export function inferImageMime(fileName: string): 'image/jpeg' | 'image/png' | 'image/webp' {
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.webp')) return 'image/webp';
  return 'image/jpeg';
}

function normalizeArchivePath(raw: string): string {
  return raw.replace(/\\/g, '/').replace(/^\/+/, '').replace(/\/+/g, '/');
}

function dirnamePosix(p: string): string {
  const idx = p.lastIndexOf('/');
  return idx === -1 ? '' : p.slice(0, idx);
}

function basenamePosix(p: string): string {
  const idx = p.lastIndexOf('/');
  return idx === -1 ? p : p.slice(idx + 1);
}

function stripExt(fileName: string): string {
  const idx = fileName.lastIndexOf('.');
  return idx === -1 ? fileName : fileName.slice(0, idx);
}

function detectSplitFromPath(p: string): 'train' | 'val' {
  const parts = p.toLowerCase().split('/');
  for (const part of parts) {
    if (part === 'val' || part === 'valid' || part === 'validation' || part === 'test') {
      return 'val';
    }
  }
  return 'train';
}

function isIgnoredEntry(rawPath: string, entry: JSZip.JSZipObject): boolean {
  if (entry.dir) return true;
  const norm = normalizeArchivePath(rawPath);
  if (!norm || norm.startsWith('__MACOSX/')) return true;
  const base = basenamePosix(norm);
  if (base.startsWith('._') || base === '.DS_Store') return true;
  return false;
}

function findOrRegisterClass(
  name: string,
  classList: string[],
  lowerToIdx: Map<string, number>,
  added: string[],
): number {
  const cleaned = name.trim() || 'object';
  const key = cleaned.toLowerCase();
  const existing = lowerToIdx.get(key);
  if (existing !== undefined) return existing;
  const newIdx = classList.length;
  classList.push(cleaned);
  lowerToIdx.set(key, newIdx);
  added.push(cleaned);
  return newIdx;
}

function parseYoloClassNamesFromYaml(yamlText: string): string[] {
  const lines = yamlText.replace(/\r/g, '').split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const match = line.match(/^\s*names\s*:\s*(.*)$/);
    if (!match) continue;
    const rest = match[1].trim();
    // Inline array syntax: names: ['cup', 'bottle'] or ["Cup", "Mug"]
    if (rest.startsWith('[') && rest.endsWith(']')) {
      const inner = rest.slice(1, -1).trim();
      if (!inner) return [];
      return inner
        .split(',')
        .map((item) => item.trim().replace(/^['"]|['"]$/g, ''))
        .filter(Boolean);
    }
    // Multiline YAML list or map syntax:
    // names:
    //   - Cup
    //   - Bottle
    // OR
    // names:
    //   0: Cup
    //   1: Bottle
    const out: string[] = [];
    const baseIndent = (line.match(/^(\s*)/)?.[1].length ?? 0);
    for (let j = i + 1; j < lines.length; j++) {
      const sub = lines[j];
      if (!sub.trim() || sub.trim().startsWith('#')) continue;
      const indent = (sub.match(/^(\s*)/)?.[1].length ?? 0);
      if (indent <= baseIndent && !/^\s*-/.test(sub)) break;
      const listMatch = sub.match(/^\s*-\s*(.+)$/);
      if (listMatch) {
        out.push(listMatch[1].trim().replace(/^['"]|['"]$/g, ''));
        continue;
      }
      const mapMatch = sub.match(/^\s*\d+\s*:\s*(.+)$/);
      if (mapMatch) {
        out.push(mapMatch[1].trim().replace(/^['"]|['"]$/g, ''));
        continue;
      }
      break;
    }
    return out;
  }
  return [];
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

function makeYoloBox(
  classId: number,
  className: string,
  cx: number,
  cy: number,
  w: number,
  h: number,
  seed: string,
): YoloBox | null {
  if (!Number.isFinite(cx) || !Number.isFinite(cy) || !Number.isFinite(w) || !Number.isFinite(h)) {
    return null;
  }
  const nw = Math.max(0.001, Math.min(1, w));
  const nh = Math.max(0.001, Math.min(1, h));
  const ncx = clamp01(cx);
  const ncy = clamp01(cy);
  return {
    id: `imp_${seed}`,
    classId,
    className,
    x: Number(ncx.toFixed(6)),
    y: Number(ncy.toFixed(6)),
    w: Number(nw.toFixed(6)),
    h: Number(nh.toFixed(6)),
  };
}

interface CocoCategory {
  id: number;
  name: string;
  supercategory?: string;
}

interface CocoImage {
  id: number;
  file_name: string;
  width?: number;
  height?: number;
}

interface CocoAnnotation {
  id?: number;
  image_id: number;
  category_id: number;
  bbox?: number[];
}

interface CocoJson {
  categories?: CocoCategory[];
  images?: CocoImage[];
  annotations?: CocoAnnotation[];
}

export async function parseDatasetArchive(
  zipFile: File,
  existingClasses: string[],
): Promise<ParsedDatasetImport> {
  const zip = await JSZip.loadAsync(zipFile);

  const imageEntries: Array<{ path: string; base: string; entry: JSZip.JSZipObject }> = [];
  const cocoCandidates: Array<{ path: string; entry: JSZip.JSZipObject }> = [];
  const txtLabelEntries: Array<{ path: string; stem: string; entry: JSZip.JSZipObject }> = [];
  const yamlEntries: Array<{ path: string; entry: JSZip.JSZipObject }> = [];
  const classesTxtEntries: JSZip.JSZipObject[] = [];

  zip.forEach((rawPath, entry) => {
    if (isIgnoredEntry(rawPath, entry)) return;
    const norm = normalizeArchivePath(rawPath);
    const base = basenamePosix(norm);
    const lower = base.toLowerCase();

    if (IMAGE_EXT_RE.test(lower)) {
      imageEntries.push({ path: norm, base, entry });
    } else if (
      lower.endsWith('.json') &&
      (lower.includes('coco') || lower.includes('annotation'))
    ) {
      cocoCandidates.push({ path: norm, entry });
    } else if (lower === 'classes.txt') {
      classesTxtEntries.push(entry);
    } else if (lower.endsWith('.yaml') || lower.endsWith('.yml')) {
      yamlEntries.push({ path: norm, entry });
    } else if (lower.endsWith('.txt') && lower !== 'readme.txt' && !lower.includes('requirements')) {
      txtLabelEntries.push({ path: norm, stem: stripExt(base), entry });
    }
  });

  if (imageEntries.length === 0) {
    throw new Error('No supported images (.jpg, .jpeg, .png, .webp) were found inside the ZIP archive.');
  }

  const finalClassNames = [...existingClasses];
  const lowerToIdx = new Map<string, number>();
  finalClassNames.forEach((name, idx) => lowerToIdx.set(name.toLowerCase(), idx));
  const classNamesToAdd: string[] = [];
  const warnings: string[] = [];

  // Map archive images for fast lookup by normalized path and basename
  const imgByPath = new Map<string, { path: string; base: string; entry: JSZip.JSZipObject }>();
  const imgsByLowerBase = new Map<string, Array<{ path: string; base: string; entry: JSZip.JSZipObject }>>();
  for (const img of imageEntries) {
    imgByPath.set(img.path.toLowerCase(), img);
    const bKey = img.base.toLowerCase();
    const list = imgsByLowerBase.get(bKey) ?? [];
    list.push(img);
    imgsByLowerBase.set(bKey, list);
  }

  // ---------------- Strategy 1: COCO JSON ----------------
  const validCocoDocs: Array<{ path: string; doc: CocoJson }> = [];
  for (const cand of cocoCandidates) {
    try {
      const parsed = JSON.parse(await cand.entry.async('text')) as CocoJson;
      if (parsed && Array.isArray(parsed.images) && Array.isArray(parsed.annotations)) {
        validCocoDocs.push({ path: cand.path, doc: parsed });
      }
    } catch {
      warnings.push(`Skipped unreadable JSON file: ${cand.path}`);
    }
  }

  if (validCocoDocs.length > 0) {
    const matchedByImagePath = new Map<string, { split: 'train' | 'val'; annotations: YoloBox[] }>();
    let totalBoxes = 0;

    for (const { path: jsonPath, doc } of validCocoDocs) {
      const jsonDir = dirnamePosix(jsonPath);
      const split = detectSplitFromPath(jsonPath);
      const usedCatIds = new Set<number>();
      for (const ann of doc.annotations ?? []) {
        usedCatIds.add(ann.category_id);
      }

      const catIdToClass = new Map<number, { classId: number; className: string }>();
      for (const cat of doc.categories ?? []) {
        // Roboflow often emits an unused dummy supercategory (id=0, supercategory="none")
        const isUnusedDummyRoot =
          cat.id === 0 &&
          String(cat.supercategory ?? '').toLowerCase() === 'none' &&
          !usedCatIds.has(0) &&
          (doc.categories?.length ?? 0) > 1;
        if (isUnusedDummyRoot) continue;
        const mappedIdx = findOrRegisterClass(cat.name, finalClassNames, lowerToIdx, classNamesToAdd);
        catIdToClass.set(cat.id, { classId: mappedIdx, className: finalClassNames[mappedIdx] });
      }

      const annsByImgId = new Map<number, CocoAnnotation[]>();
      for (const ann of doc.annotations ?? []) {
        const list = annsByImgId.get(ann.image_id) ?? [];
        list.push(ann);
        annsByImgId.set(ann.image_id, list);
      }

      for (const imgMeta of doc.images ?? []) {
        const fnameNorm = normalizeArchivePath(String(imgMeta.file_name || ''));
        const candidateRel = jsonDir ? `${jsonDir}/${fnameNorm}` : fnameNorm;
        let target = imgByPath.get(candidateRel.toLowerCase()) ?? imgByPath.get(fnameNorm.toLowerCase());
        if (!target) {
          const sameBase = imgsByLowerBase.get(basenamePosix(fnameNorm).toLowerCase()) ?? [];
          if (sameBase.length === 1) {
            target = sameBase[0];
          } else if (sameBase.length > 1 && jsonDir) {
            target = sameBase.find((m) => m.path.toLowerCase().startsWith(jsonDir.toLowerCase()));
          }
        }
        if (!target) continue;

        const imgW = Number(imgMeta.width) > 0 ? Number(imgMeta.width) : 0;
        const imgH = Number(imgMeta.height) > 0 ? Number(imgMeta.height) : 0;
        const boxes: YoloBox[] = [];
        const rawAnns = annsByImgId.get(imgMeta.id) ?? [];
        rawAnns.forEach((ann, annIdx) => {
          if (!Array.isArray(ann.bbox) || ann.bbox.length < 4) return;
          const [xmin, ymin, bw, bh] = ann.bbox.map(Number);
          if (!Number.isFinite(xmin) || !Number.isFinite(ymin) || bw <= 0 || bh <= 0) return;
          if (imgW <= 0 || imgH <= 0) return;
          const mapped = catIdToClass.get(ann.category_id) ?? {
            classId: 0,
            className: finalClassNames[0] ?? 'object',
          };
          const box = makeYoloBox(
            mapped.classId,
            mapped.className,
            (xmin + bw / 2) / imgW,
            (ymin + bh / 2) / imgH,
            bw / imgW,
            bh / imgH,
            `${imgMeta.id}_${annIdx}_${Math.random().toString(36).slice(2, 6)}`,
          );
          if (box) boxes.push(box);
        });

        totalBoxes += boxes.length;
        matchedByImagePath.set(target.path.toLowerCase(), { split, annotations: boxes });
      }
    }

    const items: ParsedImportItem[] = imageEntries.map((img) => {
      const matched = matchedByImagePath.get(img.path.toLowerCase());
      return {
        fileName: img.base,
        relativePath: img.path,
        split: matched?.split ?? detectSplitFromPath(img.path),
        mimeType: inferImageMime(img.base),
        zipEntry: img.entry,
        annotations: matched?.annotations ?? [],
      };
    });

    const backgroundImages = items.filter((it) => it.annotations.length === 0).length;
    if (matchedByImagePath.size < imageEntries.length) {
      warnings.push(
        `${imageEntries.length - matchedByImagePath.size} image(s) had no matching entry in COCO JSON (imported as 0-box background images).`,
      );
    }

    return {
      format: 'coco',
      items,
      classNamesToAdd,
      finalClassNames,
      totalBoxes,
      backgroundImages,
      unmatchedLabelFiles: 0,
      convertedPolygons: 0,
      warnings,
    };
  }

  // ---------------- Strategy 2: YOLOv5 PyTorch .txt ----------------
  if (txtLabelEntries.length > 0) {
    let externalClassNames: string[] = [];
    for (const y of yamlEntries) {
      const names = parseYoloClassNamesFromYaml(await y.entry.async('text'));
      if (names.length > 0) {
        externalClassNames = names;
        break;
      }
    }
    if (externalClassNames.length === 0 && classesTxtEntries.length > 0) {
      externalClassNames = (await classesTxtEntries[0].async('text'))
        .replace(/\r/g, '')
        .split('\n')
        .map((l: string) => l.trim())
        .filter(Boolean);
    }

    const extIdxToMapped = new Map<number, { classId: number; className: string }>();
    externalClassNames.forEach((name, idx) => {
      const mappedIdx = findOrRegisterClass(name, finalClassNames, lowerToIdx, classNamesToAdd);
      extIdxToMapped.set(idx, { classId: mappedIdx, className: finalClassNames[mappedIdx] });
    });

    const labelByPath = new Map<string, { path: string; stem: string; entry: JSZip.JSZipObject }>();
    const labelsByStem = new Map<string, Array<{ path: string; stem: string; entry: JSZip.JSZipObject }>>();
    for (const lbl of txtLabelEntries) {
      labelByPath.set(lbl.path.toLowerCase(), lbl);
      const sKey = lbl.stem.toLowerCase();
      const list = labelsByStem.get(sKey) ?? [];
      list.push(lbl);
      labelsByStem.set(sKey, list);
    }

    const usedLabelPaths = new Set<string>();
    let totalBoxes = 0;
    let convertedPolygons = 0;

    const items: ParsedImportItem[] = [];
    for (const img of imageEntries) {
      const split = detectSplitFromPath(img.path);
      const imgDir = dirnamePosix(img.path);
      const stem = stripExt(img.base);

      // Priority 1: /images/ -> /labels/ mirror path
      const mirrored = img.path.replace(/(^|\/)images\//i, '$1labels/');
      const mirrorTxt = `${dirnamePosix(mirrored) ? `${dirnamePosix(mirrored)}/` : ''}${stem}.txt`;
      const sameDirTxt = `${imgDir ? `${imgDir}/` : ''}${stem}.txt`;

      let matchedLbl =
        labelByPath.get(mirrorTxt.toLowerCase()) ??
        labelByPath.get(sameDirTxt.toLowerCase());

      // Priority 2: unique basename stem match (preferring same split folder)
      if (!matchedLbl) {
        const candidates = labelsByStem.get(stem.toLowerCase()) ?? [];
        if (candidates.length === 1) {
          matchedLbl = candidates[0];
        } else if (candidates.length > 1) {
          matchedLbl = candidates.find((c) => detectSplitFromPath(c.path) === split);
        }
      }

      const annotations: YoloBox[] = [];
      if (matchedLbl) {
        usedLabelPaths.add(matchedLbl.path.toLowerCase());
        const text = await matchedLbl.entry.async('text');
        const lines = text.replace(/\r/g, '').split('\n');
        lines.forEach((rawLine, lineIdx) => {
          const line = rawLine.trim();
          if (!line) return;
          const parts = line.split(/\s+/);
          if (parts.length < 5) return;
          const extClsId = Number.parseInt(parts[0], 10);
          if (!Number.isFinite(extClsId) || extClsId < 0) return;

          let mapped = extIdxToMapped.get(extClsId);
          if (!mapped) {
            if (externalClassNames.length === 0 && extClsId < finalClassNames.length) {
              mapped = { classId: extClsId, className: finalClassNames[extClsId] };
            } else {
              const fallbackName = `class_${extClsId}`;
              const idx = findOrRegisterClass(fallbackName, finalClassNames, lowerToIdx, classNamesToAdd);
              mapped = { classId: idx, className: finalClassNames[idx] };
            }
            extIdxToMapped.set(extClsId, mapped);
          }

          let box: YoloBox | null = null;
          if (parts.length === 5) {
            const cx = Number(parts[1]);
            const cy = Number(parts[2]);
            const bw = Number(parts[3]);
            const bh = Number(parts[4]);
            box = makeYoloBox(
              mapped.classId,
              mapped.className,
              cx,
              cy,
              bw,
              bh,
              `${stem}_${lineIdx}_${Math.random().toString(36).slice(2, 6)}`,
            );
          } else if (parts.length > 5 && parts.length % 2 === 1) {
            // Convert polygon segmentation annotation into axis-aligned bounding box
            let minX = 1;
            let maxX = 0;
            let minY = 1;
            let maxY = 0;
            let validPts = 0;
            for (let k = 1; k + 1 < parts.length; k += 2) {
              const px = Number(parts[k]);
              const py = Number(parts[k + 1]);
              if (Number.isFinite(px) && Number.isFinite(py)) {
                minX = Math.min(minX, clamp01(px));
                maxX = Math.max(maxX, clamp01(px));
                minY = Math.min(minY, clamp01(py));
                maxY = Math.max(maxY, clamp01(py));
                validPts++;
              }
            }
            if (validPts >= 3 && maxX > minX && maxY > minY) {
              convertedPolygons++;
              box = makeYoloBox(
                mapped.classId,
                mapped.className,
                (minX + maxX) / 2,
                (minY + maxY) / 2,
                maxX - minX,
                maxY - minY,
                `${stem}_${lineIdx}_${Math.random().toString(36).slice(2, 6)}`,
              );
            }
          }

          if (box) annotations.push(box);
        });
      }

      totalBoxes += annotations.length;
      items.push({
        fileName: img.base,
        relativePath: img.path,
        split,
        mimeType: inferImageMime(img.base),
        zipEntry: img.entry,
        annotations,
      });
    }

    const unmatchedLabelFiles = txtLabelEntries.length - usedLabelPaths.size;
    if (externalClassNames.length === 0) {
      warnings.push(
        'No data.yaml or classes.txt found — YOLO class IDs were matched to existing dataset classes.',
      );
    }
    if (convertedPolygons > 0) {
      warnings.push(
        `Converted ${convertedPolygons} polygon annotation(s) to axis-aligned bounding boxes for Swift-YOLO.`,
      );
    }
    if (unmatchedLabelFiles > 0) {
      warnings.push(`${unmatchedLabelFiles} .txt label file(s) had no matching image file.`);
    }

    return {
      format: 'yolo',
      items,
      classNamesToAdd,
      finalClassNames,
      totalBoxes,
      backgroundImages: items.filter((it) => it.annotations.length === 0).length,
      unmatchedLabelFiles,
      convertedPolygons,
      warnings,
    };
  }

  // ---------------- Strategy 3: Images only ----------------
  const items: ParsedImportItem[] = imageEntries.map((img) => ({
    fileName: img.base,
    relativePath: img.path,
    split: detectSplitFromPath(img.path),
    mimeType: inferImageMime(img.base),
    zipEntry: img.entry,
    annotations: [],
  }));
  warnings.push(
    'No COCO JSON or YOLO .txt labels detected — images were imported unannotated (0 boxes).',
  );
  return {
    format: 'images_only',
    items,
    classNamesToAdd: [],
    finalClassNames,
    totalBoxes: 0,
    backgroundImages: items.length,
    unmatchedLabelFiles: 0,
    convertedPolygons: 0,
    warnings,
  };
}
