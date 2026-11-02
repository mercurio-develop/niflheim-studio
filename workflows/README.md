# Workflows

Two formats, same pipeline.

`*.api.json` — what the app POSTs (`lib/comfy.ts`). One small graph per job.

`ui/` — ComfyUI UI graphs from the local clone. Open these in ComfyUI to inspect or run by hand.

Install into a local ComfyUI (creates `user/default/workflows/niflheim/`):

```bash
./scripts/install-comfy-workflows.sh
# or: COMFYUI_DIR=/path/to/ComfyUI ./scripts/install-comfy-workflows.sh
```

Nodes and weights: [`build/model-files.md`](../build/model-files.md). Audit: `node scripts/comfy-check.ts http://127.0.0.1:8188`.

## API graphs (the app)

| File | Step |
| --- | --- |
| `01_concept.api.json` | Character paint |
| `01_edit.api.json` | Character Qwen edit |
| `01_brush.api.json` | Character add / change |
| `01_fill.api.json` | Inpaint fill |
| `01_remove.api.json` | Hide / erase |
| `01_swap.api.json` | Replace a part |
| `01_change.api.json` | Change a tagged part |
| `01_parts.api.json` | SAM 3 part masks |
| `01_tags.api.json` | Florence-2 tags |
| `02_turnaround_mesh.api.json` | Hunyuan mesh from views (optional, last) |
| `02_cutout.api.json` | Character cutout |
| `02_moge.api.json` | MoGe depth |
| `02_asset_crop.api.json` | Asset crop |
| `02_set_paint.api.json` | Set paint |
| `02_set_fill.api.json` | Set fill |
| `03_shot.api.json` | LTX-2.5 shot; a full take with a keyframe guide adds the HD pass in code (`hdPass`, `features/shot/graph.ts`): latent x2 upscale + 3 steps at 1536x896 |
| `03_shot_layout.api.json` | Shot layout |
| `03_key_caption.api.json` | Keyframe caption |
| `03_key_detail.api.json` | Keyframe detail |
| `03_key_face.api.json` | Keyframe face |
| `04_effect_night.api.json` | Night effect |
| `04_effect_refine.api.json` | Effect refine |

## UI graphs (ComfyUI clone)

| File | What |
| --- | --- |
| `ui/01_concept.json` | Concept art, Z-Image Turbo |
| `ui/02_views.json` | Concept to views, Qwen Edit 2511 multi-angle |
| `ui/03_mesh.json` | Views to mesh, Hunyuan3D-2mv Turbo (the app uses this path) |
| `ui/03_mesh_textured.json` | Views to textured mesh, Pixal3D (optional) |
| `ui/04_trellis.json` | Image to 3D, TRELLIS.2 (optional) |
| `ui/05_splat.json` | Image to Gaussian splat, TripoSplat (optional; the app uses python splat) |

## VRAM peak (local 16 GB card)

Measured with `scripts/measure_vram.py` (nvidia-smi sampled during a real run, `/free` before each). The map the app reads is `PEAK_GB` in `lib/vram.ts`; a workflow missing there is a type error. Raw run: `_mw/10_takes/output/vram.md`.

| File | peak GB | resolution | frames |
| --- | --- | --- | --- |
| `01_concept` | 12.24 | 896x1152 | 1 |
| `01_edit` | 12.87 | 896x1152 | 1 |
| `01_brush` | 12.76 | 896x1152 | 1 |
| `01_fill` | 12.98 | 896x1152 | 1 |
| `01_remove` | 12.56 | 896x1152 | 1 |
| `01_swap` | 12.73 | 896x1152 | 1 |
| `01_change` | 12.71 | 896x1152 | 1 |
| `01_parts` | 4.24 | 896x1152 | 1 |
| `01_tags` | 1.01 | 896x1152 | 1 |
| `02_turnaround_mesh` | 5.5 | 896x1152 | 1 |
| `02_cutout` | 1.62 | 896x1152 | 1 |
| `02_moge` | 0.9 | 1344x768 | 1 |
| `02_asset_crop` | 0 | 896x1152 | 1 |
| `02_set_paint` | 13.82 | 1344x768 | 1 |
| `02_set_fill` | 13.58 | 1344x768 | 1 |
| `03_shot` | 13.77 | 768x448 (HD pass: 1536x896, same card peak, about 2.2x the time; `_mw/14_polishing/output/hd-shot`) | 97 |
| `03_shot_layout` | 13.95 | 768x448 | 97 |
| `03_key_caption` | 1.75 | 896x1152 | 1 |
| `03_key_detail` | 13.85 | 896x1152 | 1 |
| `03_key_face` | 13.23 | 896x1152 | 1 |
| `04_effect_night` | 13.95 (estimate) | 768x448 | 97 |
| `04_effect_refine` | 15.5 (estimate) | 1536x896 | 97 |

The two effect graphs are not measured: their LoRAs are not installed locally, so they run on Comfy Cloud only. The values are estimates; replace them after a real local run.
