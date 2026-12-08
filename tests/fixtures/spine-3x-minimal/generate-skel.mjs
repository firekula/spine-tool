import { writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Synthetic Spine 3.5/3.6/3.7 binary fixtures. They contain no artwork or
 * project data. Field order follows the pinned official `spine-csharp`
 * `SkeletonBinary.cs` for each version line.
 *
 * 3.5 and 3.6 share a layout. The 3.7 fixture additionally covers the audio
 * path, IK compress/stretch/uniform, event audio, and the 5-entry IK timeline.
 */
function createSkeleton({ version, spine37 }) {
  const bytes = [];

  function writeByte(value) {
    bytes.push(value & 0xff);
  }

  function writeVarint(value) {
    let remaining = value >>> 0;
    while (true) {
      const next = remaining & 0x7f;
      remaining >>>= 7;
      writeByte(remaining === 0 ? next : next | 0x80);
      if (remaining === 0) return;
    }
  }

  function writeString(value) {
    if (value === null) {
      writeVarint(0);
      return;
    }
    const encoded = new TextEncoder().encode(value);
    writeVarint(encoded.length + 1);
    bytes.push(...encoded);
  }

  function writeFloat(value) {
    const buffer = new ArrayBuffer(4);
    new DataView(buffer).setFloat32(0, value);
    bytes.push(...new Uint8Array(buffer));
  }

  function writeInt32(value) {
    const buffer = new ArrayBuffer(4);
    new DataView(buffer).setInt32(0, value);
    bytes.push(...new Uint8Array(buffer));
  }

  const nonessential = spine37;

  writeString(null); // hash
  writeString(version);
  writeFloat(100); // width
  writeFloat(100); // height
  writeByte(nonessential ? 1 : 0);
  if (nonessential) {
    writeFloat(60); // fps
    writeString(null); // imagesPath
    writeString(null); // 3.7 audioPath
  }

  writeVarint(1); // bones
  writeString("root");
  writeFloat(0); // rotation
  writeFloat(0); // x
  writeFloat(0); // y
  writeFloat(1); // scaleX
  writeFloat(1); // scaleY
  writeFloat(0); // shearX
  writeFloat(0); // shearY
  writeFloat(0); // length
  writeVarint(0); // transform mode: normal
  if (nonessential) writeInt32(-1); // bone color

  writeVarint(1); // slots
  writeString("body");
  writeVarint(0); // bone index
  writeInt32(-1); // color: opaque white
  writeInt32(-1); // no dark color
  writeString("Регион");
  writeVarint(0); // blend mode: normal

  if (spine37) {
    writeVarint(1); // IK constraints
    writeString("ik");
    writeVarint(0); // order
    writeVarint(1); // bone count
    writeVarint(0); // bone index
    writeVarint(0); // target bone
    writeFloat(1); // mix
    writeByte(1); // bend direction
    writeByte(1); // compress
    writeByte(1); // stretch
    writeByte(0); // uniform
  } else {
    writeVarint(0); // IK constraints
  }
  writeVarint(0); // transform constraints
  writeVarint(0); // path constraints

  writeVarint(1); // default skin slot count
  writeVarint(0); // slot index
  writeVarint(1); // attachments in slot
  writeString("Регион"); // attachment map key
  writeString("Регион"); // attachment's own name
  writeByte(0); // attachment type: region
  writeString(null); // path: fall back to the attachment name
  writeFloat(0); // rotation
  writeFloat(0); // x
  writeFloat(0); // y
  writeFloat(1); // scaleX
  writeFloat(1); // scaleY
  writeFloat(20); // width
  writeFloat(10); // height
  writeInt32(-1); // color: opaque white

  writeVarint(0); // additional skins

  if (spine37) {
    writeVarint(1); // events
    writeString("boom");
    writeVarint(4); // int value, zigzag encoded as 7
    writeFloat(2); // float value
    writeString("hi"); // string value
    writeString("boom.wav"); // audio path
    writeFloat(0.5); // volume
    writeFloat(-0.25); // balance
  } else {
    writeVarint(0); // events
  }

  writeVarint(1); // animations
  writeString("animation");
  writeVarint(0); // slot timelines
  if (spine37) {
    writeVarint(0); // bone timelines
    writeVarint(1); // IK timelines
    writeVarint(0); // IK constraint index
    writeVarint(2); // frame count
    writeFloat(0); // frame 0 time
    writeFloat(1); // mix
    writeByte(1); // bend direction
    writeByte(1); // compress
    writeByte(0); // stretch
    writeByte(0); // linear curve
    writeFloat(1); // frame 1 time
    writeFloat(0); // mix
    writeByte(-1); // bend direction (0xff)
    writeByte(0); // compress
    writeByte(0); // stretch
  } else {
    writeVarint(1); // bone timeline groups
    writeVarint(0); // bone index
    writeVarint(1); // timelines for this bone
    writeByte(0); // timeline type: rotate
    writeVarint(2); // frame count
    writeFloat(0); // frame 0 time
    writeFloat(0); // frame 0 angle
    writeByte(0); // linear curve
    writeFloat(1); // frame 1 time
    writeFloat(90); // frame 1 angle
    writeVarint(0); // IK timelines
  }
  writeVarint(0); // transform timelines
  writeVarint(0); // path timelines
  writeVarint(0); // deform timelines
  writeVarint(0); // draw order timeline
  writeVarint(0); // event timeline

  return Uint8Array.from(bytes);
}

const fixtureDirectory = dirname(fileURLToPath(import.meta.url));
await writeFile(
  resolve(fixtureDirectory, "minimal-35.skel"),
  createSkeleton({ version: "3.5.51", spine37: false }),
);
await writeFile(
  resolve(fixtureDirectory, "minimal-36.skel"),
  createSkeleton({ version: "3.6.53", spine37: false }),
);
await writeFile(
  resolve(fixtureDirectory, "minimal-37.skel"),
  createSkeleton({ version: "3.7.90", spine37: true }),
);
