import type { PixelSize } from "@/lib/atlas/restore-math";
import type { AtlasDocument } from "@/lib/atlas/types";

/** Raw RGBA pixels of one decoded texture page. */
export interface PagePixels extends PixelSize {
  data: Uint8ClampedArray;
}

/** One packed rectangle of a page, in Atlas page coordinates. */
export interface PackedRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** PNG pixels per Atlas page pixel. */
export interface PageScale {
  x: number;
  y: number;
}

export type PageGridKind = "atlas-page-grid" | "rescaled-page";

export interface PageGridDecision {
  /** Grid the export reads Regions on. */
  kind: PageGridKind;
  /** `rescaled-page` scales the decoded PNG onto the declared grid by this factor. */
  scale: PageScale;
  /** Misalignment of each candidate, 0 meaning every Region sits on its pixels. */
  misalignment: { atlasPageGrid: number; rescaledPage: number };
}

/** A rescaled page must be at least this much better aligned than the raw one. */
export const RESCALE_IMPROVEMENT = 0.5;
/**
 * ...and good in absolute terms. Measured on real assets: a page that really
 * was resized maps onto the declared grid within 0.004, while stretching a PNG
 * that belongs to a different page still leaves 0.015 or more of the content
 * outside the packed rectangles. Anything in between keeps the declared read
 * and is reported instead of being stretched into a plausible-looking export.
 */
export const RESCALE_MAX_MISALIGNMENT = 0.01;
/** Alpha above which a pixel counts as content while probing. */
const CONTENT_ALPHA = 8;
/** Bounds the resampled page buffer, matching the raw texture read budget. */
export const MAX_PAGE_GRID_PIXELS = 16_777_216;

function usable(size: PixelSize | null | undefined): size is PixelSize {
  return !!size
    && Number.isSafeInteger(size.width) && Number.isSafeInteger(size.height)
    && size.width > 0 && size.height > 0;
}

function clamp(value: number, low: number, high: number): number {
  return Math.min(high, Math.max(low, value));
}

/**
 * Share of the page's content that its packed rectangles do not cover, at 0 for
 * a page whose Regions describe every pixel they hold.
 *
 * Padding-free packing leaves nothing outside the rectangles, so content that no
 * Region claims means the rectangles sit on the wrong pixels — which is how a PNG
 * that no longer matches its Atlas page grid is caught. It stays 0 for a PNG
 * whose trailing transparent rows were trimmed, because trimming removes no
 * content at all.
 */
export function pageGridMisalignment(
  pixels: PagePixels,
  regions: readonly PackedRect[],
  scale: PageScale,
): number {
  const { width, height, data } = pixels;
  if (regions.length === 0) return 1;
  const covered = new Uint8Array(width * height);
  for (const region of regions) {
    const left = clamp(Math.round(region.x * scale.x), 0, width);
    const right = clamp(Math.round((region.x + region.width) * scale.x), 0, width);
    const top = clamp(Math.round(region.y * scale.y), 0, height);
    const bottom = clamp(Math.round((region.y + region.height) * scale.y), 0, height);
    for (let y = top; y < bottom; y += 1) {
      covered.fill(1, y * width + left, y * width + right);
    }
  }

  let content = 0;
  let described = 0;
  for (let index = 0; index < covered.length; index += 1) {
    if (data[index * 4 + 3]! <= CONTENT_ALPHA) continue;
    content += 1;
    if (covered[index]) described += 1;
  }
  // A page without content cannot tell the two mappings apart; keep the read
  // that needs no rewriting.
  return content === 0 ? 0 : (content - described) / content;
}

/**
 * Decides how a decoded PNG maps onto the page grid its Atlas declares.
 *
 * Spine's Runtime normalises Region UVs by the declared page size, so a PNG
 * whose pixels were resized after export is sampled at `x * imageWidth /
 * declaredWidth`. Reading raw pixels at the declared coordinates — which is
 * right when only trailing transparent rows were trimmed — would crop every
 * Region off its sprite. The two cases are told apart by scoring how much of
 * the page's content each mapping leaves outside the packed rectangles: a PNG
 * that was resized stops matching them, while trimmed transparent rows change
 * nothing. A page that fits neither keeps the raw read instead of guessing.
 */
export function decidePageGrid(input: {
  decoded: PagePixels;
  declared?: PixelSize | null;
  regions: readonly PackedRect[];
}): PageGridDecision {
  const { decoded, declared, regions } = input;
  const identity: PageScale = { x: 1, y: 1 };
  const sameSize = !usable(declared)
    || (decoded.width === declared.width && decoded.height === declared.height);
  if (sameSize) {
    return {
      kind: "atlas-page-grid",
      scale: identity,
      misalignment: { atlasPageGrid: 0, rescaledPage: 0 },
    };
  }

  const scale: PageScale = {
    x: decoded.width / declared.width,
    y: decoded.height / declared.height,
  };
  const atlasPageGrid = pageGridMisalignment(decoded, regions, identity);
  const rescaledPage = pageGridMisalignment(decoded, regions, scale);
  const rescaleWins = rescaledPage <= atlasPageGrid * RESCALE_IMPROVEMENT
    && rescaledPage <= RESCALE_MAX_MISALIGNMENT;
  return {
    kind: rescaleWins ? "rescaled-page" : "atlas-page-grid",
    scale: rescaleWins ? scale : identity,
    misalignment: { atlasPageGrid, rescaledPage },
  };
}

/**
 * Resamples a decoded page onto the grid the Atlas declares, so every packed
 * rectangle can be read at its own coordinates again.
 *
 * Channels are accumulated weighted by Alpha, which keeps straight-alpha edges
 * from darkening and leaves premultiplied pages premultiplied.
 */
export function resamplePagePixels(source: PagePixels, target: PixelSize): PagePixels {
  const { width: sourceWidth, height: sourceHeight, data } = source;
  if (!usable(target)) throw new Error("重采样目标尺寸无效。");
  const { width, height } = target;
  if (sourceWidth === width && sourceHeight === height) return source;
  if (width * height > MAX_PAGE_GRID_PIXELS) {
    throw new Error(
      `纹理页按 Atlas 声明尺寸重采样需要 ${width}×${height} 像素，超过 ${MAX_PAGE_GRID_PIXELS} 像素安全预算。`,
    );
  }

  const scaleX = sourceWidth / width;
  const scaleY = sourceHeight / height;
  const output = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    const startY = y * scaleY;
    const endY = startY + scaleY;
    const firstY = Math.floor(startY);
    const lastY = Math.min(sourceHeight, Math.ceil(endY));
    for (let x = 0; x < width; x += 1) {
      const startX = x * scaleX;
      const endX = startX + scaleX;
      const firstX = Math.floor(startX);
      const lastX = Math.min(sourceWidth, Math.ceil(endX));
      let weightSum = 0;
      let alphaSum = 0;
      let redSum = 0;
      let greenSum = 0;
      let blueSum = 0;
      for (let sourceY = firstY; sourceY < lastY; sourceY += 1) {
        const weightY = Math.min(endY, sourceY + 1) - Math.max(startY, sourceY);
        if (weightY <= 0) continue;
        for (let sourceX = firstX; sourceX < lastX; sourceX += 1) {
          const weightX = Math.min(endX, sourceX + 1) - Math.max(startX, sourceX);
          if (weightX <= 0) continue;
          const weight = weightX * weightY;
          const offset = (sourceY * sourceWidth + sourceX) * 4;
          const alpha = data[offset + 3]!;
          weightSum += weight;
          alphaSum += alpha * weight;
          redSum += data[offset]! * alpha * weight;
          greenSum += data[offset + 1]! * alpha * weight;
          blueSum += data[offset + 2]! * alpha * weight;
        }
      }
      if (weightSum === 0) continue;
      const offset = (y * width + x) * 4;
      output[offset + 3] = Math.round(alphaSum / weightSum);
      if (alphaSum > 0) {
        output[offset] = Math.round(redSum / alphaSum);
        output[offset + 1] = Math.round(greenSum / alphaSum);
        output[offset + 2] = Math.round(blueSum / alphaSum);
      }
    }
  }
  return { width, height, data: output };
}

/** User-facing summary of the mapping an export used for one page. */
export function describePageGridDecision(
  pageName: string,
  declared: PixelSize,
  decoded: PixelSize,
  decision: PageGridDecision,
): string {
  if (decision.kind === "rescaled-page") {
    return `纹理页「${pageName}」实际 ${decoded.width}×${decoded.height}，Atlas 声明 ${declared.width}×${declared.height}；PNG 已被整体缩放，导出前先按比例还原到声明尺寸再提取 Region（对应运行时按声明尺寸归一化 UV 的采样位置）。`;
  }
  return `纹理页「${pageName}」实际 ${decoded.width}×${decoded.height}，Atlas 声明 ${declared.width}×${declared.height}；两者像素网格无法用缩放解释（按声明坐标读取的错位 ${decision.misalignment.atlasPageGrid.toFixed(2)}，按比例换算后 ${decision.misalignment.rescaledPage.toFixed(2)}），已按声明坐标直接读取，导出结果可能错位。`;
}

/** Deficit a page may have before the PNG stops looking like a trimmed one. */
const TRIM_ABSOLUTE_PIXELS = 8;
const TRIM_RELATIVE = 0.02;

function trimBudget(declared: number): number {
  return Math.max(TRIM_ABSOLUTE_PIXELS, Math.ceil(declared * TRIM_RELATIVE));
}

/** One page whose decoded PNG is not the size the Atlas declares. */
export interface AtlasPageSizeMismatch {
  pageName: string;
  declared: PixelSize;
  decoded: PixelSize;
  /**
   * True when the difference can only be trailing transparent rows or columns
   * trimmed after export — the case an official splitter pads. False means the
   * PNG was resized or otherwise no longer shares the declared pixel grid.
   */
  trimOnly: boolean;
}

export function declaredPageSize(page: {
  declaredWidth?: number;
  declaredHeight?: number;
  width: number;
  height: number;
}): PixelSize {
  return {
    width: page.declaredWidth ?? page.width,
    height: page.declaredHeight ?? page.height,
  };
}

/**
 * Lists every decoded page whose pixel size differs from the declared one.
 *
 * A PNG that is a few pixels short on the right or bottom lost transparent
 * rows after export and is padded, as the official splitter does. Anything
 * else means the PNG no longer shares the declared pixel grid, so an export
 * has to decide how to map it — and the user should hear about it up front.
 */
export function collectPageSizeMismatches(atlas: AtlasDocument): AtlasPageSizeMismatch[] {
  const mismatches: AtlasPageSizeMismatch[] = [];
  for (const page of atlas.pages) {
    const declared = declaredPageSize(page);
    const decoded = { width: page.imageWidth ?? 0, height: page.imageHeight ?? 0 };
    if (declared.width <= 0 || declared.height <= 0) continue;
    if (decoded.width <= 0 || decoded.height <= 0) continue;
    if (declared.width === decoded.width && declared.height === decoded.height) continue;
    const trimOnly = decoded.width <= declared.width
      && decoded.height <= declared.height
      && declared.width - decoded.width <= trimBudget(declared.width)
      && declared.height - decoded.height <= trimBudget(declared.height);
    mismatches.push({ pageName: page.name, declared, decoded, trimOnly });
  }
  return mismatches;
}

/** One user-facing line describing a page whose PNG is not the declared size. */
export function describePageSizeMismatch(mismatch: AtlasPageSizeMismatch): string {
  return `纹理页「${mismatch.pageName}」实际 ${mismatch.decoded.width}×${mismatch.decoded.height}，Atlas 声明 ${mismatch.declared.width}×${mismatch.declared.height}。`;
}
