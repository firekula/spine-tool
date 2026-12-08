import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { spine as spine35 } from "../../vendor/spine-runtime-3.5/spine-webgl.js";
import { spine as spine36 } from "../../vendor/spine-runtime-3.6/spine-webgl.js";
import { spine as spine37 } from "../../vendor/spine-runtime-3.7/spine-webgl.js";
import {
  createLegacySkeletonBinary,
  type LegacyBinaryFormat,
} from "@/lib/spine/legacy-skeleton-binary";

const fixtureDirectory = resolve(import.meta.dirname, "../fixtures/spine-3x-minimal");

function fixture(version: LegacyBinaryFormat): string {
  return resolve(fixtureDirectory, `minimal-${version.replace(".", "")}.skel`);
}

function createLoader(spine: any) {
  const fakeRegion = {
    renderObject: null,
    u: 0, v: 0, u2: 1, v2: 1, rotate: false,
    width: 20, height: 10, originalWidth: 20, originalHeight: 10,
    offsetX: 0, offsetY: 0, degrees: 0, index: -1, page: {},
  };
  return {
    newRegionAttachment: (_skin: unknown, name: string) => {
      const attachment = new spine.RegionAttachment(name);
      attachment.setRegion(fakeRegion);
      return attachment;
    },
    newMeshAttachment: (name: string) => {
      const attachment = new spine.MeshAttachment(name);
      attachment.region = fakeRegion;
      return attachment;
    },
    newBoundingBoxAttachment: (name: string) => new spine.BoundingBoxAttachment(name),
    newPathAttachment: (name: string) => new spine.PathAttachment(name),
    newPointAttachment: (name: string) => new spine.PointAttachment(name),
    newClippingAttachment: (name: string) => new spine.ClippingAttachment(name),
  };
}

function read(version: LegacyBinaryFormat, spine: any) {
  const SkeletonBinary = createLegacySkeletonBinary(spine, version);
  return new SkeletonBinary(createLoader(spine)).readSkeletonData(
    new Uint8Array(readFileSync(fixture(version))),
  );
}

describe.each([
  ["3.5", spine35],
  ["3.6", spine36],
] as const)("Spine %s SKEL 读取器", (version, spine) => {
  it("读取骨骼、Slot、Region 附件、UTF-8 名称与旋转时间线", () => {
    const data = read(version, spine);

    expect(data.version).toBe(version === "3.5" ? "3.5.51" : "3.6.53");
    expect(data.bones.map(({ name }: { name: string }) => name)).toEqual(["root"]);
    expect(data.slots.map(({ name }: { name: string }) => name)).toEqual(["body"]);

    const attachment = data.skins[0].getAttachment(0, "Регион");
    expect(attachment).toBeInstanceOf(spine.RegionAttachment);
    expect(attachment.path).toBe("Регион");
    expect(attachment.width).toBe(20);
    expect(attachment.height).toBe(10);

    const [animation] = data.animations;
    expect(animation.duration).toBe(1);
    expect(animation.timelines[0]).toBeInstanceOf(spine.RotateTimeline);
    expect(Array.from(animation.timelines[0].frames)).toEqual([0, 0, 1, 90]);
  });
});

describe("Spine 3.7 SKEL 读取器", () => {
  it("读取 3.7 的 IK 参数、事件音频和 5 项 IK 时间线", () => {
    const data = read("3.7", spine37);

    expect(data.version).toBe("3.7.90");
    expect(data.ikConstraints[0]).toMatchObject({
      name: "ik",
      bendDirection: 1,
      compress: true,
      stretch: true,
      uniform: false,
    });
    expect(data.events[0]).toMatchObject({
      name: "boom",
      intValue: 2,
      floatValue: 2,
      stringValue: "hi",
      audioPath: "boom.wav",
      volume: 0.5,
      balance: -0.25,
    });

    const [animation] = data.animations;
    expect(animation.duration).toBe(1);
    expect(animation.timelines[0]).toBeInstanceOf(spine37.IkConstraintTimeline);
    expect(Array.from(animation.timelines[0].frames)).toEqual([0, 1, 1, 1, 0, 1, 0, -1, 0, 0]);
  });

  it("三个 legacy adapter 都声明 SKEL 能力", async () => {
    const modules = await Promise.all([
      import("@/lib/spine/runtime-3_5"),
      import("@/lib/spine/runtime-3_6"),
      import("@/lib/spine/runtime-3_7"),
    ]);
    for (const module of modules) {
      expect(module.capabilities).toEqual({ skeletonJson: true, skeletonBinary: true });
    }
  });
});
