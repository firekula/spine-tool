/**
 * Binary skeleton reader for the official Spine 3.5/3.6/3.7 Web Runtimes.
 *
 * Those `spine-ts` builds ship `SkeletonJson` but no `SkeletonBinary`. This
 * module ports the binary format from the official `spine-csharp`
 * `SkeletonBinary.cs` at the pinned commits and builds the selected
 * same-version runtime's data objects. It is not a cross-version converter:
 * the caller passes the namespace of the version it is loading for.
 *
 * 3.5 and 3.6 share the same byte layout (their official C# readers differ
 * only in a Unity preprocessor line); 3.7 adds audio paths, IK
 * compress/stretch/uniform, event audio, and two IK timeline booleans.
 *
 * Derived from the official Spine Runtimes source; see the matching
 * vendor runtime LICENSE folder for the applicable license.
 */

export type LegacyBinaryFormat = "3.5" | "3.6" | "3.7";

const ATTACHMENT_REGION = 0;
const ATTACHMENT_BOUNDING_BOX = 1;
const ATTACHMENT_MESH = 2;
const ATTACHMENT_LINKED_MESH = 3;
const ATTACHMENT_PATH = 4;
const ATTACHMENT_POINT = 5;
const ATTACHMENT_CLIPPING = 6;

const BONE_ROTATE = 0;
const BONE_TRANSLATE = 1;
const BONE_SCALE = 2;
const BONE_SHEAR = 3;

const SLOT_ATTACHMENT = 0;
const SLOT_COLOR = 1;
const SLOT_TWO_COLOR = 2;

const PATH_POSITION = 0;
const PATH_SPACING = 1;
const PATH_MIX = 2;

const CURVE_STEPPED = 1;
const CURVE_BEZIER = 2;

const ROTATE_ENTRIES = 2;
const TRANSLATE_ENTRIES = 3;
const COLOR_ENTRIES = 5;
const TWO_COLOR_ENTRIES = 8;
const IK_ENTRIES = 3;
const TRANSFORM_ENTRIES = 5;
const PATH_POSITION_ENTRIES = 2;
const PATH_MIX_ENTRIES = 3;

const POSITION_MODE_FIXED = 0;
const SPACING_MODE_LENGTH = 0;
const SPACING_MODE_FIXED = 1;

interface Vertices {
  bones: number[] | null;
  vertices: number[];
}

interface LinkedMesh {
  mesh: any;
  skin: string | null;
  slotIndex: number;
  parent: string;
}

interface Timeline {
  frames: ArrayLike<number>;
  setFrame(...args: any[]): void;
  setStepped?(frameIndex: number): void;
  setCurve?(frameIndex: number, ...args: number[]): void;
}

class BinaryInput {
  private readonly view: DataView;
  private offset = 0;

  constructor(private readonly bytes: Uint8Array) {
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }

  readByte(): number {
    return this.view.getUint8(this.offset++);
  }

  readSByte(): number {
    const value = this.readByte();
    return value > 0x7f ? value - 0x100 : value;
  }

  readBoolean(): boolean {
    return this.readByte() !== 0;
  }

  readInt32(): number {
    const value = this.view.getInt32(this.offset);
    this.offset += 4;
    return value;
  }

  readFloat(): number {
    const value = this.view.getFloat32(this.offset);
    this.offset += 4;
    return value;
  }

  readVarint(optimizePositive: boolean): number {
    let b = this.readByte();
    let result = b & 0x7f;
    if ((b & 0x80) !== 0) {
      b = this.readByte();
      result |= (b & 0x7f) << 7;
      if ((b & 0x80) !== 0) {
        b = this.readByte();
        result |= (b & 0x7f) << 14;
        if ((b & 0x80) !== 0) {
          b = this.readByte();
          result |= (b & 0x7f) << 21;
          if ((b & 0x80) !== 0) result |= (this.readByte() & 0x7f) << 28;
        }
      }
    }
    return optimizePositive ? result : (result >> 1) ^ -(result & 1);
  }

  readString(): string | null {
    const byteCount = this.readVarint(true);
    if (byteCount === 0) return null;
    if (byteCount === 1) return "";
    const length = byteCount - 1;
    const value = new TextDecoder().decode(this.bytes.subarray(this.offset, this.offset + length));
    this.offset += length;
    return value;
  }
}

function colorChannels(value: number): [number, number, number, number] {
  return [
    ((value >>> 24) & 0xff) / 255,
    ((value >>> 16) & 0xff) / 255,
    ((value >>> 8) & 0xff) / 255,
    (value & 0xff) / 255,
  ];
}

function darkColorChannels(value: number): [number, number, number] {
  return [
    ((value >>> 16) & 0xff) / 255,
    ((value >>> 8) & 0xff) / 255,
    (value & 0xff) / 255,
  ];
}

/**
 * Shape-compatible with the `SkeletonBinary` constructor the runtime bridge
 * expects. The intentional difference from 3.8+ readers is that this reads the
 * 3.5/3.6/3.7 layout and constructs objects from the supplied namespace.
 */
export class LegacySkeletonBinary {
  scale = 1;
  private readonly linkedMeshes: LinkedMesh[] = [];

  constructor(
    private readonly attachmentLoader: any,
    private readonly spine: any,
    private readonly format: LegacyBinaryFormat = "3.6",
  ) {
    if (!attachmentLoader) throw new Error("attachmentLoader cannot be null.");
  }

  readSkeletonData(binary: Uint8Array): any {
    const input = new BinaryInput(binary);
    const scale = this.scale;
    const skeletonData: any = new this.spine.SkeletonData();
    skeletonData.name = "";

    // 3.6 header: hash, version, width, height, nonessential; no x/y and no audio path.
    skeletonData.hash = input.readString();
    if (skeletonData.hash?.length === 0) skeletonData.hash = null;
    skeletonData.version = input.readString();
    if (skeletonData.version?.length === 0) skeletonData.version = null;
    skeletonData.width = input.readFloat();
    skeletonData.height = input.readFloat();
    const nonessential = input.readBoolean();
    if (nonessential) {
      skeletonData.fps = input.readFloat();
      skeletonData.imagesPath = input.readString();
      if (!skeletonData.imagesPath) skeletonData.imagesPath = null;
      if (this.format === "3.7") {
        skeletonData.audioPath = input.readString();
        if (!skeletonData.audioPath) skeletonData.audioPath = null;
      }
    }

    const boneCount = input.readVarint(true);
    for (let i = 0; i < boneCount; i += 1) {
      const name = input.readString();
      const parent = i === 0 ? null : skeletonData.bones[input.readVarint(true)];
      const data = new this.spine.BoneData(i, name as string, parent);
      data.rotation = input.readFloat();
      data.x = input.readFloat() * scale;
      data.y = input.readFloat() * scale;
      data.scaleX = input.readFloat();
      data.scaleY = input.readFloat();
      data.shearX = input.readFloat();
      data.shearY = input.readFloat();
      data.length = input.readFloat() * scale;
      data.transformMode = input.readVarint(true);
      if (nonessential) input.readInt32(); // Bone color is editor-only.
      skeletonData.bones.push(data);
    }

    const slotCount = input.readVarint(true);
    for (let i = 0; i < slotCount; i += 1) {
      const slotName = input.readString();
      const boneData = skeletonData.bones[input.readVarint(true)];
      const data = new this.spine.SlotData(i, slotName as string, boneData);
      const [r, g, b, a] = colorChannels(input.readInt32());
      data.color.set(r, g, b, a);
      const darkColor = input.readInt32();
      if (darkColor !== -1) {
        const [r2, g2, b2] = darkColorChannels(darkColor);
        data.darkColor = new this.spine.Color(r2, g2, b2, 1);
      }
      data.attachmentName = input.readString() as string;
      data.blendMode = input.readVarint(true);
      skeletonData.slots.push(data);
    }

    const ikCount = input.readVarint(true);
    for (let i = 0; i < ikCount; i += 1) {
      const data = new this.spine.IkConstraintData(input.readString() as string);
      data.order = input.readVarint(true);
      const bones = input.readVarint(true);
      for (let ii = 0; ii < bones; ii += 1) data.bones.push(skeletonData.bones[input.readVarint(true)]);
      data.target = skeletonData.bones[input.readVarint(true)];
      data.mix = input.readFloat();
      data.bendDirection = input.readSByte();
      if (this.format === "3.7") {
        data.compress = input.readBoolean();
        data.stretch = input.readBoolean();
        data.uniform = input.readBoolean();
      }
      skeletonData.ikConstraints.push(data);
    }

    const transformCount = input.readVarint(true);
    for (let i = 0; i < transformCount; i += 1) {
      const data = new this.spine.TransformConstraintData(input.readString() as string);
      data.order = input.readVarint(true);
      const bones = input.readVarint(true);
      for (let ii = 0; ii < bones; ii += 1) data.bones.push(skeletonData.bones[input.readVarint(true)]);
      data.target = skeletonData.bones[input.readVarint(true)];
      data.local = input.readBoolean();
      data.relative = input.readBoolean();
      data.offsetRotation = input.readFloat();
      data.offsetX = input.readFloat() * scale;
      data.offsetY = input.readFloat() * scale;
      data.offsetScaleX = input.readFloat();
      data.offsetScaleY = input.readFloat();
      data.offsetShearY = input.readFloat();
      data.rotateMix = input.readFloat();
      data.translateMix = input.readFloat();
      data.scaleMix = input.readFloat();
      data.shearMix = input.readFloat();
      skeletonData.transformConstraints.push(data);
    }

    const pathCount = input.readVarint(true);
    for (let i = 0; i < pathCount; i += 1) {
      const data = new this.spine.PathConstraintData(input.readString() as string);
      data.order = input.readVarint(true);
      const bones = input.readVarint(true);
      for (let ii = 0; ii < bones; ii += 1) data.bones.push(skeletonData.bones[input.readVarint(true)]);
      data.target = skeletonData.slots[input.readVarint(true)];
      data.positionMode = input.readVarint(true);
      data.spacingMode = input.readVarint(true);
      data.rotateMode = input.readVarint(true);
      data.offsetRotation = input.readFloat();
      data.position = input.readFloat();
      if (data.positionMode === POSITION_MODE_FIXED) data.position *= scale;
      data.spacing = input.readFloat();
      if (data.spacingMode === SPACING_MODE_LENGTH || data.spacingMode === SPACING_MODE_FIXED) {
        data.spacing *= scale;
      }
      data.rotateMix = input.readFloat();
      data.translateMix = input.readFloat();
      skeletonData.pathConstraints.push(data);
    }

    const defaultSkin = this.readSkin(input, skeletonData, "default", nonessential);
    if (defaultSkin) {
      skeletonData.defaultSkin = defaultSkin;
      skeletonData.skins.push(defaultSkin);
    }
    const skinCount = input.readVarint(true);
    for (let i = 0; i < skinCount; i += 1) {
      skeletonData.skins.push(this.readSkin(input, skeletonData, input.readString(), nonessential));
    }

    for (const linked of this.linkedMeshes) {
      const skin = linked.skin == null ? skeletonData.defaultSkin : skeletonData.findSkin(linked.skin);
      if (!skin) throw new Error(`Skin not found: ${linked.skin}`);
      const parent = skin.getAttachment(linked.slotIndex, linked.parent);
      if (!parent) throw new Error(`Parent mesh not found: ${linked.parent}`);
      linked.mesh.setParentMesh(parent);
      linked.mesh.updateUVs();
    }
    this.linkedMeshes.length = 0;

    const eventCount = input.readVarint(true);
    for (let i = 0; i < eventCount; i += 1) {
      const data = new this.spine.EventData(input.readString() as string);
      data.intValue = input.readVarint(false);
      data.floatValue = input.readFloat();
      data.stringValue = input.readString() ?? "";
      if (this.format === "3.7") {
        data.audioPath = input.readString();
        if (data.audioPath != null) {
          data.volume = input.readFloat();
          data.balance = input.readFloat();
        }
      }
      skeletonData.events.push(data);
    }

    const animationCount = input.readVarint(true);
    for (let i = 0; i < animationCount; i += 1) {
      this.readAnimation(input, input.readString() as string, skeletonData);
    }

    return skeletonData;
  }

  private readSkin(
    input: BinaryInput,
    skeletonData: any,
    skinName: string | null,
    nonessential: boolean,
  ): any | null {
    const slotCount = input.readVarint(true);
    if (slotCount === 0) return null;
    const skin = new this.spine.Skin(skinName as string);
    for (let i = 0; i < slotCount; i += 1) {
      const slotIndex = input.readVarint(true);
      const attachmentCount = input.readVarint(true);
      for (let ii = 0; ii < attachmentCount; ii += 1) {
        const name = input.readString() as string;
        const attachment = this.readAttachment(input, skeletonData, skin, slotIndex, name, nonessential);
        if (attachment) skin.addAttachment(slotIndex, name, attachment);
      }
    }
    return skin;
  }

  private readAttachment(
    input: BinaryInput,
    skeletonData: any,
    skin: any,
    slotIndex: number,
    attachmentName: string,
    nonessential: boolean,
  ): any | null {
    const scale = this.scale;
    let name = input.readString();
    if (name == null) name = attachmentName;
    const type = input.readByte();

    switch (type) {
      case ATTACHMENT_REGION: {
        let path = input.readString();
        const rotation = input.readFloat();
        const x = input.readFloat();
        const y = input.readFloat();
        const scaleX = input.readFloat();
        const scaleY = input.readFloat();
        const width = input.readFloat();
        const height = input.readFloat();
        const color = input.readInt32();
        if (path == null) path = name;

        const region = this.attachmentLoader.newRegionAttachment(skin, name, path);
        if (!region) return null;
        region.path = path;
        region.x = x * scale;
        region.y = y * scale;
        region.scaleX = scaleX;
        region.scaleY = scaleY;
        region.rotation = rotation;
        region.width = width * scale;
        region.height = height * scale;
        const [r, g, b, a] = colorChannels(color);
        region.color.set(r, g, b, a);
        region.updateOffset();
        return region;
      }

      case ATTACHMENT_BOUNDING_BOX: {
        const vertexCount = input.readVarint(true);
        const vertices = this.readVertices(input, vertexCount);
        if (nonessential) input.readInt32();
        const box = this.attachmentLoader.newBoundingBoxAttachment(skin, name);
        if (!box) return null;
        box.worldVerticesLength = vertexCount << 1;
        box.vertices = vertices.vertices;
        box.bones = vertices.bones;
        return box;
      }

      case ATTACHMENT_MESH: {
        let path = input.readString();
        const color = input.readInt32();
        const vertexCount = input.readVarint(true);
        const regionUVs = this.readFloatArray(input, vertexCount << 1, 1);
        const triangles = this.readShortArray(input);
        const vertices = this.readVertices(input, vertexCount);
        const hullLength = input.readVarint(true);
        let edges: number[] | null = null;
        let width = 0;
        let height = 0;
        if (nonessential) {
          edges = this.readShortArray(input);
          width = input.readFloat();
          height = input.readFloat();
        }
        if (path == null) path = name;

        const mesh = this.attachmentLoader.newMeshAttachment(skin, name, path);
        if (!mesh) return null;
        mesh.path = path;
        const [r, g, b, a] = colorChannels(color);
        mesh.color.set(r, g, b, a);
        mesh.bones = vertices.bones;
        mesh.vertices = vertices.vertices;
        mesh.worldVerticesLength = vertexCount << 1;
        mesh.triangles = triangles;
        mesh.regionUVs = regionUVs;
        mesh.updateUVs();
        mesh.hullLength = hullLength << 1;
        if (nonessential) {
          mesh.edges = edges;
          mesh.width = width * scale;
          mesh.height = height * scale;
        }
        return mesh;
      }

      case ATTACHMENT_LINKED_MESH: {
        let path = input.readString();
        const color = input.readInt32();
        const skinName = input.readString();
        const parent = input.readString() as string;
        const inheritDeform = input.readBoolean();
        let width = 0;
        let height = 0;
        if (nonessential) {
          width = input.readFloat();
          height = input.readFloat();
        }
        if (path == null) path = name;

        const mesh = this.attachmentLoader.newMeshAttachment(skin, name, path);
        if (!mesh) return null;
        mesh.path = path;
        const [r, g, b, a] = colorChannels(color);
        mesh.color.set(r, g, b, a);
        mesh.inheritDeform = inheritDeform;
        if (nonessential) {
          mesh.width = width * scale;
          mesh.height = height * scale;
        }
        this.linkedMeshes.push({ mesh, skin: skinName, slotIndex, parent });
        return mesh;
      }

      case ATTACHMENT_PATH: {
        const closed = input.readBoolean();
        const constantSpeed = input.readBoolean();
        const vertexCount = input.readVarint(true);
        const vertices = this.readVertices(input, vertexCount);
        const lengths = new Array<number>(vertexCount / 3);
        for (let i = 0; i < lengths.length; i += 1) lengths[i] = input.readFloat() * scale;
        if (nonessential) input.readInt32();

        const path = this.attachmentLoader.newPathAttachment(skin, name);
        if (!path) return null;
        path.closed = closed;
        path.constantSpeed = constantSpeed;
        path.worldVerticesLength = vertexCount << 1;
        path.vertices = vertices.vertices;
        path.bones = vertices.bones;
        path.lengths = lengths;
        return path;
      }

      case ATTACHMENT_POINT: {
        const rotation = input.readFloat();
        const x = input.readFloat();
        const y = input.readFloat();
        if (nonessential) input.readInt32();

        const point = this.attachmentLoader.newPointAttachment(skin, name);
        if (!point) return null;
        point.x = x * scale;
        point.y = y * scale;
        point.rotation = rotation;
        return point;
      }

      case ATTACHMENT_CLIPPING: {
        const endSlotIndex = input.readVarint(true);
        const vertexCount = input.readVarint(true);
        const vertices = this.readVertices(input, vertexCount);
        if (nonessential) input.readInt32();

        const clip = this.attachmentLoader.newClippingAttachment(skin, name);
        if (!clip) return null;
        clip.endSlot = skeletonData.slots[endSlotIndex];
        clip.worldVerticesLength = vertexCount << 1;
        clip.vertices = vertices.vertices;
        clip.bones = vertices.bones;
        return clip;
      }

      default:
        return null;
    }
  }

  private readVertices(input: BinaryInput, vertexCount: number): Vertices {
    const scale = this.scale;
    const verticesLength = vertexCount << 1;
    if (!input.readBoolean()) {
      return { vertices: this.readFloatArray(input, verticesLength, scale), bones: null };
    }

    const weights: number[] = [];
    const bones: number[] = [];
    for (let i = 0; i < vertexCount; i += 1) {
      const boneCount = input.readVarint(true);
      bones.push(boneCount);
      for (let ii = 0; ii < boneCount; ii += 1) {
        bones.push(input.readVarint(true));
        weights.push(input.readFloat() * scale);
        weights.push(input.readFloat() * scale);
        weights.push(input.readFloat());
      }
    }
    return { vertices: weights, bones };
  }

  private readFloatArray(input: BinaryInput, count: number, scale: number): number[] {
    const values = new Array<number>(count);
    if (scale === 1) {
      for (let i = 0; i < count; i += 1) values[i] = input.readFloat();
    } else {
      for (let i = 0; i < count; i += 1) values[i] = input.readFloat() * scale;
    }
    return values;
  }

  private readShortArray(input: BinaryInput): number[] {
    const count = input.readVarint(true);
    const values = new Array<number>(count);
    for (let i = 0; i < count; i += 1) values[i] = (input.readByte() << 8) | input.readByte();
    return values;
  }

  private readAnimation(input: BinaryInput, name: string, skeletonData: any): void {
    const timelines: Timeline[] = [];
    const scale = this.scale;
    let duration = 0;

    const slotTimelineCount = input.readVarint(true);
    for (let i = 0; i < slotTimelineCount; i += 1) {
      const slotIndex = input.readVarint(true);
      const timelineCount = input.readVarint(true);
      for (let ii = 0; ii < timelineCount; ii += 1) {
        const timelineType = input.readByte();
        const frameCount = input.readVarint(true);
        if (timelineType === SLOT_ATTACHMENT) {
          const timeline = new this.spine.AttachmentTimeline(frameCount);
          timeline.slotIndex = slotIndex;
          for (let frameIndex = 0; frameIndex < frameCount; frameIndex += 1) {
            timeline.setFrame(frameIndex, input.readFloat(), input.readString() as string);
          }
          timelines.push(timeline);
          duration = Math.max(duration, timeline.frames[frameCount - 1]!);
        } else if (timelineType === SLOT_COLOR) {
          const timeline = new this.spine.ColorTimeline(frameCount);
          timeline.slotIndex = slotIndex;
          for (let frameIndex = 0; frameIndex < frameCount; frameIndex += 1) {
            const time = input.readFloat();
            const [r, g, b, a] = colorChannels(input.readInt32());
            timeline.setFrame(frameIndex, time, r, g, b, a);
            if (frameIndex < frameCount - 1) this.readCurve(input, frameIndex, timeline);
          }
          timelines.push(timeline);
          duration = Math.max(duration, timeline.frames[(frameCount - 1) * COLOR_ENTRIES]!);
        } else if (timelineType === SLOT_TWO_COLOR) {
          const timeline = new this.spine.TwoColorTimeline(frameCount);
          timeline.slotIndex = slotIndex;
          for (let frameIndex = 0; frameIndex < frameCount; frameIndex += 1) {
            const time = input.readFloat();
            const [r, g, b, a] = colorChannels(input.readInt32());
            const [r2, g2, b2] = darkColorChannels(input.readInt32());
            timeline.setFrame(frameIndex, time, r, g, b, a, r2, g2, b2);
            if (frameIndex < frameCount - 1) this.readCurve(input, frameIndex, timeline);
          }
          timelines.push(timeline);
          duration = Math.max(duration, timeline.frames[(frameCount - 1) * TWO_COLOR_ENTRIES]!);
        }
      }
    }

    const boneTimelineCount = input.readVarint(true);
    for (let i = 0; i < boneTimelineCount; i += 1) {
      const boneIndex = input.readVarint(true);
      const timelineCount = input.readVarint(true);
      for (let ii = 0; ii < timelineCount; ii += 1) {
        const timelineType = input.readByte();
        const frameCount = input.readVarint(true);
        if (timelineType === BONE_ROTATE) {
          const timeline = new this.spine.RotateTimeline(frameCount);
          timeline.boneIndex = boneIndex;
          for (let frameIndex = 0; frameIndex < frameCount; frameIndex += 1) {
            timeline.setFrame(frameIndex, input.readFloat(), input.readFloat());
            if (frameIndex < frameCount - 1) this.readCurve(input, frameIndex, timeline);
          }
          timelines.push(timeline);
          duration = Math.max(duration, timeline.frames[(frameCount - 1) * ROTATE_ENTRIES]!);
        } else if (
          timelineType === BONE_TRANSLATE
          || timelineType === BONE_SCALE
          || timelineType === BONE_SHEAR
        ) {
          const timeline = timelineType === BONE_SCALE
            ? new this.spine.ScaleTimeline(frameCount)
            : timelineType === BONE_SHEAR
              ? new this.spine.ShearTimeline(frameCount)
              : new this.spine.TranslateTimeline(frameCount);
          const timelineScale = timelineType === BONE_TRANSLATE ? scale : 1;
          timeline.boneIndex = boneIndex;
          for (let frameIndex = 0; frameIndex < frameCount; frameIndex += 1) {
            timeline.setFrame(
              frameIndex,
              input.readFloat(),
              input.readFloat() * timelineScale,
              input.readFloat() * timelineScale,
            );
            if (frameIndex < frameCount - 1) this.readCurve(input, frameIndex, timeline);
          }
          timelines.push(timeline);
          duration = Math.max(duration, timeline.frames[(frameCount - 1) * TRANSLATE_ENTRIES]!);
        }
      }
    }

    const ikTimelineCount = input.readVarint(true);
    const ikEntries = this.format === "3.7" ? 5 : IK_ENTRIES;
    for (let i = 0; i < ikTimelineCount; i += 1) {
      const index = input.readVarint(true);
      const frameCount = input.readVarint(true);
      const timeline = new this.spine.IkConstraintTimeline(frameCount);
      timeline.ikConstraintIndex = index;
      for (let frameIndex = 0; frameIndex < frameCount; frameIndex += 1) {
        if (this.format === "3.7") {
          timeline.setFrame(
            frameIndex,
            input.readFloat(),
            input.readFloat(),
            input.readSByte(),
            input.readBoolean(),
            input.readBoolean(),
          );
        } else {
          timeline.setFrame(frameIndex, input.readFloat(), input.readFloat(), input.readSByte());
        }
        if (frameIndex < frameCount - 1) this.readCurve(input, frameIndex, timeline);
      }
      timelines.push(timeline);
      duration = Math.max(duration, timeline.frames[(frameCount - 1) * ikEntries]!);
    }

    const transformTimelineCount = input.readVarint(true);
    for (let i = 0; i < transformTimelineCount; i += 1) {
      const index = input.readVarint(true);
      const frameCount = input.readVarint(true);
      const timeline = new this.spine.TransformConstraintTimeline(frameCount);
      timeline.transformConstraintIndex = index;
      for (let frameIndex = 0; frameIndex < frameCount; frameIndex += 1) {
        timeline.setFrame(
          frameIndex,
          input.readFloat(),
          input.readFloat(),
          input.readFloat(),
          input.readFloat(),
          input.readFloat(),
        );
        if (frameIndex < frameCount - 1) this.readCurve(input, frameIndex, timeline);
      }
      timelines.push(timeline);
      duration = Math.max(duration, timeline.frames[(frameCount - 1) * TRANSFORM_ENTRIES]!);
    }

    const pathTimelineCount = input.readVarint(true);
    for (let i = 0; i < pathTimelineCount; i += 1) {
      const index = input.readVarint(true);
      const data = skeletonData.pathConstraints[index];
      const timelineCount = input.readVarint(true);
      for (let ii = 0; ii < timelineCount; ii += 1) {
        const timelineType = input.readSByte();
        const frameCount = input.readVarint(true);
        if (timelineType === PATH_POSITION || timelineType === PATH_SPACING) {
          const timeline = timelineType === PATH_SPACING
            ? new this.spine.PathConstraintSpacingTimeline(frameCount)
            : new this.spine.PathConstraintPositionTimeline(frameCount);
          let timelineScale = 1;
          if (timelineType === PATH_SPACING) {
            if (data.spacingMode === SPACING_MODE_LENGTH || data.spacingMode === SPACING_MODE_FIXED) {
              timelineScale = scale;
            }
          } else if (data.positionMode === POSITION_MODE_FIXED) {
            timelineScale = scale;
          }
          timeline.pathConstraintIndex = index;
          for (let frameIndex = 0; frameIndex < frameCount; frameIndex += 1) {
            timeline.setFrame(frameIndex, input.readFloat(), input.readFloat() * timelineScale);
            if (frameIndex < frameCount - 1) this.readCurve(input, frameIndex, timeline);
          }
          timelines.push(timeline);
          duration = Math.max(duration, timeline.frames[(frameCount - 1) * PATH_POSITION_ENTRIES]!);
        } else if (timelineType === PATH_MIX) {
          const timeline = new this.spine.PathConstraintMixTimeline(frameCount);
          timeline.pathConstraintIndex = index;
          for (let frameIndex = 0; frameIndex < frameCount; frameIndex += 1) {
            timeline.setFrame(frameIndex, input.readFloat(), input.readFloat(), input.readFloat());
            if (frameIndex < frameCount - 1) this.readCurve(input, frameIndex, timeline);
          }
          timelines.push(timeline);
          duration = Math.max(duration, timeline.frames[(frameCount - 1) * PATH_MIX_ENTRIES]!);
        }
      }
    }

    const deformTimelineCount = input.readVarint(true);
    for (let i = 0; i < deformTimelineCount; i += 1) {
      const skin = skeletonData.skins[input.readVarint(true)];
      const slotTimelineCount = input.readVarint(true);
      for (let ii = 0; ii < slotTimelineCount; ii += 1) {
        const slotIndex = input.readVarint(true);
        const attachmentCount = input.readVarint(true);
        for (let iii = 0; iii < attachmentCount; iii += 1) {
          const attachmentName = input.readString() as string;
          const attachment = skin.getAttachment(slotIndex, attachmentName);
          if (!attachment) throw new Error(`Attachment not found: ${attachmentName}`);
          const weighted = attachment.bones != null;
          const vertices: number[] = attachment.vertices;
          const deformLength = weighted ? vertices.length / 3 * 2 : vertices.length;

          const frameCount = input.readVarint(true);
          const timeline = new this.spine.DeformTimeline(frameCount);
          timeline.slotIndex = slotIndex;
          timeline.attachment = attachment;
          for (let frameIndex = 0; frameIndex < frameCount; frameIndex += 1) {
            const time = input.readFloat();
            let deform: number[];
            const end = input.readVarint(true);
            if (end === 0) {
              deform = weighted ? new Array<number>(deformLength).fill(0) : vertices;
            } else {
              deform = new Array<number>(deformLength).fill(0);
              const start = input.readVarint(true);
              const endIndex = end + start;
              for (let v = start; v < endIndex; v += 1) {
                deform[v] = scale === 1 ? input.readFloat() : input.readFloat() * scale;
              }
              if (!weighted) {
                for (let v = 0; v < deform.length; v += 1) deform[v]! += vertices[v]!;
              }
            }
            timeline.setFrame(frameIndex, time, deform);
            if (frameIndex < frameCount - 1) this.readCurve(input, frameIndex, timeline);
          }
          timelines.push(timeline);
          duration = Math.max(duration, timeline.frames[frameCount - 1]!);
        }
      }
    }

    const drawOrderCount = input.readVarint(true);
    if (drawOrderCount > 0) {
      const timeline = new this.spine.DrawOrderTimeline(drawOrderCount);
      const slotCount = skeletonData.slots.length;
      for (let i = 0; i < drawOrderCount; i += 1) {
        const time = input.readFloat();
        const offsetCount = input.readVarint(true);
        const drawOrder = new Array<number>(slotCount).fill(-1);
        const unchanged = new Array<number>(slotCount - offsetCount);
        let originalIndex = 0;
        let unchangedIndex = 0;
        for (let ii = 0; ii < offsetCount; ii += 1) {
          const slotIndex = input.readVarint(true);
          while (originalIndex !== slotIndex) unchanged[unchangedIndex++] = originalIndex++;
          drawOrder[originalIndex + input.readVarint(true)] = originalIndex++;
        }
        while (originalIndex < slotCount) unchanged[unchangedIndex++] = originalIndex++;
        for (let ii = slotCount - 1; ii >= 0; ii -= 1) {
          if (drawOrder[ii] === -1) drawOrder[ii] = unchanged[--unchangedIndex]!;
        }
        timeline.setFrame(i, time, drawOrder);
      }
      timelines.push(timeline);
      duration = Math.max(duration, timeline.frames[drawOrderCount - 1]!);
    }

    const eventCount = input.readVarint(true);
    if (eventCount > 0) {
      const timeline = new this.spine.EventTimeline(eventCount);
      for (let i = 0; i < eventCount; i += 1) {
        const time = input.readFloat();
        const eventData = skeletonData.events[input.readVarint(true)];
        const event = new this.spine.Event(time, eventData);
        event.intValue = input.readVarint(false);
        event.floatValue = input.readFloat();
        event.stringValue = input.readBoolean() ? (input.readString() as string) : eventData.stringValue;
        if (this.format === "3.7" && eventData.audioPath != null) {
          event.volume = input.readFloat();
          event.balance = input.readFloat();
        }
        timeline.setFrame(i, event);
      }
      timelines.push(timeline);
      duration = Math.max(duration, timeline.frames[eventCount - 1]!);
    }

    skeletonData.animations.push(new this.spine.Animation(name, timelines as any[], duration));
  }

  private readCurve(input: BinaryInput, frameIndex: number, timeline: Timeline): void {
    switch (input.readByte()) {
      case CURVE_STEPPED:
        timeline.setStepped?.(frameIndex);
        break;
      case CURVE_BEZIER:
        timeline.setCurve?.(
          frameIndex,
          input.readFloat(),
          input.readFloat(),
          input.readFloat(),
          input.readFloat(),
        );
        break;
      default:
        break;
    }
  }
}

/** Creates a `SkeletonBinary` constructor bound to one official runtime namespace. */
export function createLegacySkeletonBinary(spine: any, format: LegacyBinaryFormat) {
  return class SkeletonBinary extends LegacySkeletonBinary {
    constructor(attachmentLoader: any) {
      super(attachmentLoader, spine, format);
    }
  };
}
