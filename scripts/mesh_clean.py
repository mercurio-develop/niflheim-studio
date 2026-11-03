"""Clean Hunyuan3D-2's shape before colouring. Hunyuan builds inside a voxel cube; a background it
mistakes for the object (a grey studio, a shadow) comes out as flat walls and a floor on that
cube's faces, and the marching cubes leave thousands of loose specks. This drops the faces that lie
flat against a side of the mesh's box and cover most of it (soles on the floor cover little), then
keeps the largest piece and any piece nearly as big (a part the figure holds apart from it), but no
flat sheet, so what is left is the figure alone.

Usage: mesh_clean.py IN.glb OUT.glb
Prints JSON: {"glb", "faces" (before, after), "walls" (faces dropped on walls), "pieces" (kept, of)}."""
import json
import sys

import numpy as np
import trimesh

NEAR = 0.03  # how close to a side of the mesh's box, as a share of its size, a flat face must lie
FLAT = 0.9  # |normal . axis| above this is flat against that side (within ~25 degrees)
WALL = 0.5  # flat faces covering this share of a side of the box are a wall, not soles or a hand
KEEP = 0.1  # a piece with this share of the largest piece's faces is a part, not a speck


def walls(m):
    """Faces of a wall: flat, against a side of the mesh's box, and covering most of that side."""
    lo, hi = m.bounds
    size = hi - lo
    near = NEAR * size.max()
    corners, n, area = m.vertices[m.faces], m.face_normals, m.area_faces
    drop = np.zeros(len(m.faces), bool)
    for ax in range(3):
        side = np.prod(np.delete(size, ax))
        for b, out in ((lo[ax], -1), (hi[ax], 1)):
            on = (np.abs(corners[:, :, ax] - b) < near).all(axis=1) & (np.abs(n[:, ax]) > FLAT)
            if area[on & (n[:, ax] * out > 0)].sum() > WALL * side:
                drop |= on
    return drop


def clean(m):
    drop = walls(m)
    m = m.copy()
    m.update_faces(~drop)
    m.remove_unreferenced_vertices()
    near = NEAR * np.ptp(m.vertices, axis=0).max()
    pieces = m.split(only_watertight=False)
    # A flat sheet (a wall standing apart from the figure) is not a part either.
    solid = [p for p in pieces if np.ptp(p.vertices, axis=0).min() > near] or pieces
    big = max(len(p.faces) for p in solid)
    kept = [p for p in solid if len(p.faces) >= KEEP * big]
    return trimesh.util.concatenate(kept), int(drop.sum()), len(kept), len(pieces)


if __name__ == "__main__":
    src, out = sys.argv[1:3]
    mesh = trimesh.load(src, force="mesh")
    cleaned, dropped, kept, of = clean(mesh)
    cleaned.export(out)
    print(json.dumps({"glb": out, "faces": [len(mesh.faces), len(cleaned.faces)], "walls": dropped, "pieces": [kept, of]}))
