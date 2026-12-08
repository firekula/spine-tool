# Spine 3.5/3.6/3.7 minimal SKEL fixtures

`minimal-35.skel`, `minimal-36.skel`, and `minimal-37.skel` are synthetic
binary skeletons generated without any user artwork or project data. Each has
one root bone, one slot, one region attachment with a Cyrillic name, and an
animation. `minimal-37.skel` additionally covers the 3.7 audio path, IK
compress/stretch/uniform, event audio, and 5-entry IK timeline.

Field order follows the pinned official `spine-csharp` `SkeletonBinary` for the
corresponding version line. `minimal.atlas` only provides the matching page and
region name for browser/export tests.

Regenerate the fixtures with:

```sh
node tests/fixtures/spine-3x-minimal/generate-skel.mjs
```
