# NIFLheim Studio

**Make a short film from one character and one painting.** Design a character, turn a painting
into a 3D stage, direct each shot with a camera move, and LTX-2.5 makes the takes. The picked
takes are cut into one MP4. Open weights only, run on Comfy Cloud or your own 16 GB GPU.

Built on the [Comfy SDK](https://docs.comfy.org/development/api-development/sdks) for Comfy's
[Open Source Higgsfield](https://comfy.org/open-source-higgsfield/).

## How it works

Four steps, left to right on the timeline:

1. **Character**: describe someone or drop in a photo, pick a concept. **Generate** makes every
   side of them and a reference sheet (faces, props, all four views).
2. **Scene**: paint a place or drop in a painting. It becomes a 3D stage; stand the character in it.
3. **Shot**: one row per shot. Say what happens and pick how the take is made:
   - **Character direction**: the take follows the character's sheet (best for acting, faces, dialogue).
   - **Camera & motion**: the take follows a camera move made on the 3D stage, or your own
     greybox video from Blender (**Import video**).

   **Shot** makes the takes; the steadiest one is picked. **Next shot from its last frame**
   chains shots so one starts where the last one ended.
4. **Reel**: put the picked takes in order, choose how each leads into the next (cut, fade,
   dip, seam), add an effect (HD, night), and **Export** one MP4.

## Quick start (Comfy Cloud, no GPU needed)

You need a Comfy Cloud API key from [platform.comfy.org](https://platform.comfy.org).

### With Docker (simplest)

```bash
git clone https://github.com/mercurio-develop/niflheim-studio.git
cd niflheim-studio
cp .env.example .env
# in .env: COMFY_BASE_URL=   (empty)   and   COMFY_API_KEY=<your key>
docker compose up -d
```

Open http://localhost:4800. Your projects are kept in `./data`.

### Without Docker

Needs Node 22.18+, ffmpeg, and [uv](https://docs.astral.sh/uv/) for the Python helpers.

```bash
git clone https://github.com/mercurio-develop/niflheim-studio.git
cd niflheim-studio
npm ci
cp .env.example .env                 # set COMFY_BASE_URL empty and COMFY_API_KEY
uv venv .pyenv && uv pip install --python .pyenv/bin/python -r scripts/requirements.txt
echo "NIFL_PYTHON=$PWD/.pyenv/bin/python" >> .env
npm run build && npm start           # http://localhost:4800
```

`npm run dev` runs it in development mode instead. If your shell sets `NODE_ENV=development`,
build with `NODE_ENV=production npm run build`.

The badge at the top right says **Cloud · online** when the key works.

## Use your own GPU (local ComfyUI)

An NVIDIA GPU with 16 GB, ComfyUI v0.38+ and the node packs and models in
[`build/model-files.md`](build/model-files.md). Leave `COMFY_API_KEY` empty and keep
`COMFY_BASE_URL=http://127.0.0.1:8189`, then:

```bash
./scripts/install-comfy-workflows.sh                # copy the graphs into ComfyUI
./scripts/comfy-proxy.sh                            # Comfy API proxy on :8189 (the app talks to it)
node scripts/comfy-check.ts http://127.0.0.1:8188   # check every node and model is there
```

With Docker, point it at the proxy on the host: `COMFY_BASE_URL=http://host.docker.internal:8189`.

## Run it online

The Docker image needs no GPU, so any server with Docker (x86, about 4 GB free) can host it
while Comfy Cloud renders: copy the repo, set `COMFY_API_KEY` in `.env`, `docker compose up -d`,
and serve port 4800 (for example behind a reverse proxy or a Cloudflare tunnel).

> **Keep it private.** The app has no login. Everyone who can open the URL shares the same
> projects and spends credits on your Comfy key. Put it behind access control (a VPN, Cloudflare
> Access, or basic auth on your reverse proxy); never expose it to the open internet as is.

## Settings (`.env`)

| Variable | What it does |
| --- | --- |
| `COMFY_API_KEY` | Your Comfy Cloud key. Set it and leave `COMFY_BASE_URL` empty to use Comfy Cloud. |
| `COMFY_BASE_URL` | The local Comfy API proxy (`http://127.0.0.1:8189`). Empty means Comfy Cloud. |
| `COMFYUI_URL` | The local ComfyUI itself, for uploads and freeing VRAM (`http://127.0.0.1:8188`). |
| `NIFL_PYTHON` | The Python with `scripts/requirements.txt` (already set inside the Docker image). |
| `LTX_INGREDIENTS_LORA` | The Ingredients IC-LoRA file: Comfy Cloud has the LTX-2.3 one, a local ComfyUI can use 2.5. |

## Project layout

```
app/          pages (one per step)
features/     each step's server actions and components
lib/comfy.ts  every ComfyUI call (Comfy SDK, local or Cloud)
workflows/    the ComfyUI graphs the app runs
scripts/      Comfy proxy, proof scripts, Python helpers (stage fill, take scoring, the reel)
data/         your projects (not in git)
```

## Models and licences

Open-weight models only: Z-Image Turbo, Qwen-Image-Edit-2511 (+ Lightning LoRA), Florence-2,
SAM 3, BiRefNet, MoGe-2, Hunyuan3D-2 MV, and LTX-2.5 with its Gemma 4 text encoder and its
Layout-to-Render and Ingredients IC-LoRAs. Files and licences:
[`build/model-files.md`](build/model-files.md); third-party assets:
[`THIRD_PARTY_NOTICES/`](THIRD_PARTY_NOTICES/README.md).

Two to know: LTX-2.5 (LTX-2.x Community License) is free under USD 10M yearly revenue, and
Hunyuan3D-2 (the optional 3D model of the character) is not licensed in the EU, the UK or South Korea.

Code: [MIT](LICENSE). Model weights are not in this repository and keep their own licences.
