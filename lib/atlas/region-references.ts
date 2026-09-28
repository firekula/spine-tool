import type { AtlasDocument } from "@/lib/atlas/types";

export type RegionReferenceProblemKind = "outer-whitespace" | "missing";

/**
 * Atlas regions holding the same artwork as a missing reference, matched by the
 * pixel size the skeleton records for the attachment. Renaming a Region without
 * re-exporting both files leaves exactly this signature: the name is gone, the
 * sprite is still there, and the runtime only reports "Region not found in atlas".
 */
export interface RegionNameSuggestion {
  /** Atlas regions whose original pixel size equals the attachment's. */
  regionNames: string[];
  /** Attachment size, in the skeleton's logical units, the candidates matched. */
  width: number;
  height: number;
}

export interface RegionReferenceProblem {
  kind: RegionReferenceProblemKind;
  slotName: string;
  attachmentName: string;
  /** Region name the skeleton asks the atlas for (attachment `path`, else the attachment name). */
  referencedName: string;
  /** Atlas region name that matches once outer whitespace is removed; only for `outer-whitespace`. */
  atlasRegionName?: string;
  /** Same-size candidates; only for `missing`, and only when the skeleton states a size. */
  suggestion?: RegionNameSuggestion;
}

/** Atlas region sizes are logical, so a page `scale` has to be undone. */
function logicalRegionSize(
  region: { originalWidth: number; originalHeight: number },
  page: { scale?: number } | undefined,
): { width: number; height: number } {
  const scale = page?.scale;
  const factor = typeof scale === "number" && Number.isFinite(scale) && scale > 0 ? 1 / scale : 1;
  return { width: region.originalWidth * factor, height: region.originalHeight * factor };
}

function suggestionFor(
  attachment: Record<string, unknown>,
  atlas: AtlasDocument,
  takenNames: ReadonlySet<string>,
): RegionNameSuggestion | undefined {
  const { width, height } = attachment;
  if (typeof width !== "number" || typeof height !== "number") return undefined;
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return undefined;
  const pages = new Map(atlas.pages.map((page) => [page.name, page]));
  const regionNames = atlas.regions
    .filter((region) => !takenNames.has(region.name))
    .filter((region) => {
      const size = logicalRegionSize(region, pages.get(region.pageName));
      return Math.abs(size.width - width) <= 1 && Math.abs(size.height - height) <= 1;
    })
    .map((region) => region.name);
  return regionNames.length === 0 ? undefined : { regionNames, width, height };
}

// Region and mesh attachments are the only kinds that resolve a region in the
// atlas. Linked meshes inherit their parent's region, and bounding boxes,
// paths, clipping and points have no texture region at all.
const REGION_BACKED_TYPES = new Set<string | undefined>([undefined, "region", "mesh"]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Name the Runtime looks a region up by.
 *
 * `SkeletonJson.readAttachment` starts from the attachment map's key, then
 * replaces it with the attachment's own `name` field when present, and finally
 * takes `path` for the lookup — so an attachment stored as
 * `"UFO": { "name": "1" }` resolves the atlas region `1`, not `UFO`. Reading
 * only `path`/key reports a rename that never happened.
 */
function referencedRegionName(attachment: Record<string, unknown>, attachmentName: string): string {
  if (typeof attachment.path === "string") return attachment.path;
  if (typeof attachment.name === "string") return attachment.name;
  return attachmentName;
}

/**
 * Finds region/mesh attachments whose atlas lookup cannot succeed.
 *
 * Spine trims the outer whitespace of every Atlas region name while parsing,
 * but keeps an attachment `path` verbatim. A `path` such as `"yanjing "` in the
 * skeleton therefore never matches the atlas region `yanjing`, and the runtime
 * only reports the generic "Region not found in atlas" error. This detects that
 * mismatch (and genuinely missing regions) before the runtime is asked to load.
 */
export function findRegionReferenceProblems(
  atlas: AtlasDocument,
  skeletonJson: unknown,
): RegionReferenceProblem[] {
  if (!isRecord(skeletonJson) || !Array.isArray(skeletonJson.skins)) return [];
  const regionNames = new Set(atlas.regions.map((region) => region.name));
  // Regions another attachment already resolves keep their artwork for that
  // attachment, so they are not offered as a rename candidate.
  const takenNames = new Set<string>();
  for (const skin of skeletonJson.skins) {
    if (!isRecord(skin) || !isRecord(skin.attachments)) continue;
    for (const slotAttachments of Object.values(skin.attachments)) {
      if (!isRecord(slotAttachments)) continue;
      for (const [attachmentName, attachment] of Object.entries(slotAttachments)) {
        if (!isRecord(attachment)) continue;
        const type = typeof attachment.type === "string" ? attachment.type : undefined;
        if (!REGION_BACKED_TYPES.has(type)) continue;
        const referencedName = referencedRegionName(attachment, attachmentName);
        if (regionNames.has(referencedName)) takenNames.add(referencedName);
      }
    }
  }

  const problems: RegionReferenceProblem[] = [];
  for (const skin of skeletonJson.skins) {
    if (!isRecord(skin) || !isRecord(skin.attachments)) continue;
    for (const [slotName, slotAttachments] of Object.entries(skin.attachments)) {
      if (!isRecord(slotAttachments)) continue;
      for (const [attachmentName, attachment] of Object.entries(slotAttachments)) {
        if (!isRecord(attachment)) continue;
        const type = typeof attachment.type === "string" ? attachment.type : undefined;
        if (!REGION_BACKED_TYPES.has(type)) continue;
        const referencedName = referencedRegionName(attachment, attachmentName);
        if (regionNames.has(referencedName)) continue;
        const trimmedName = referencedName.trim();
        const whitespaceOnly = trimmedName !== referencedName && regionNames.has(trimmedName);
        problems.push({
          kind: whitespaceOnly ? "outer-whitespace" : "missing",
          slotName,
          attachmentName,
          referencedName,
          atlasRegionName: whitespaceOnly ? trimmedName : undefined,
          suggestion: whitespaceOnly ? undefined : suggestionFor(attachment, atlas, takenNames),
        });
      }
    }
  }
  return problems;
}
