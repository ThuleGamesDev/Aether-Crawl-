#!/usr/bin/env python3
"""Slice generated 3×3 enemy atlases into padded, independent PNG sprites."""

from __future__ import annotations

import argparse
import csv
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont


ROOT = Path(__file__).resolve().parents[1]
DEFAULT_SOURCE_DIR = ROOT / "docs/evidence/AB_R1B_HF1/art-audit/generated-static-enemies"
DEFAULT_OUTPUT_DIR = DEFAULT_SOURCE_DIR / "processed"
ASSET_DIR = ROOT / "public/assets/maze/enemies"
SOURCE_SIZE = 1254
GRID_SIZE = 3
CELL_SIZE = SOURCE_SIZE // GRID_SIZE
ALPHA_CUTOFF = 64
MAX_CONTENT_SIZE = round(CELL_SIZE * 0.85)
FLOORLINE_INSET = 4
ATLAS_GUTTER = 64
SPRITE_IDS = (
    (
        "tomb_plunderer", "labyrinth_raider", "stygian_ooze",
        "cyclopean_brute", "forge_wraith", "restless_shade",
        "bronze_automaton", "empusa", "gorgon_seer",
    ),
    (
        "cursed_champion", "bronze_gateward", "stygian_ooze_matriarch",
        "vow_broken_champion", "tomb_robber_archon", "labyrinth_maw",
        "chthonic_hierophant", "serpent_gate_colossus", "restless_king",
    ),
    (
        "cistern_titan", "bronze_tyrant", "basalt_lord",
        "guardian_cyclopean_mason", "cistern_nereid", "chthonic_drake",
        "guardian_serpent_priestess", "guardian_lamia_cistern", "guardian_threadbound_warden",
    ),
)


def crop_sprite(source: Image.Image, row: int, column: int) -> Image.Image:
    left = column * CELL_SIZE
    top = row * CELL_SIZE
    cell = source.crop((left, top, left + CELL_SIZE, top + CELL_SIZE))
    alpha = cell.getchannel("A").point(lambda value: value if value >= ALPHA_CUTOFF else 0)
    cell.putalpha(alpha)
    bounds = alpha.getbbox()
    if not bounds:
        raise ValueError(f"atlas cell {row},{column} has no visible sprite after alpha cleanup")

    # This proves that the generated content did not touch a cell edge before
    # it is scaled into its safe output margin.
    edge_pixels = [
        alpha.crop((0, 0, CELL_SIZE, 1)),
        alpha.crop((0, CELL_SIZE - 1, CELL_SIZE, CELL_SIZE)),
        alpha.crop((0, 0, 1, CELL_SIZE)),
        alpha.crop((CELL_SIZE - 1, 0, CELL_SIZE, CELL_SIZE)),
    ]
    if any(edge.getbbox() for edge in edge_pixels):
        raise ValueError(f"atlas cell {row},{column} touches a crop edge; review the source atlas")

    sprite = cell.crop(bounds)
    scale = min(MAX_CONTENT_SIZE / sprite.width, MAX_CONTENT_SIZE / sprite.height)
    size = (max(1, round(sprite.width * scale)), max(1, round(sprite.height * scale)))
    sprite = sprite.resize(size, Image.Resampling.NEAREST)
    output = Image.new("RGBA", (CELL_SIZE, CELL_SIZE), (0, 0, 0, 0))
    output.alpha_composite(sprite, ((CELL_SIZE - size[0]) // 2, CELL_SIZE - FLOORLINE_INSET - size[1]))
    return output


def make_padded_atlas(sprites: list[Image.Image]) -> Image.Image:
    length = GRID_SIZE * CELL_SIZE + (GRID_SIZE - 1) * ATLAS_GUTTER
    atlas = Image.new("RGBA", (length, length), (0, 0, 0, 0))
    for index, sprite in enumerate(sprites):
        row, column = divmod(index, GRID_SIZE)
        atlas.alpha_composite(sprite, (column * (CELL_SIZE + ATLAS_GUTTER), row * (CELL_SIZE + ATLAS_GUTTER)))
    return atlas


def make_contact_sheet(sprites_by_id: dict[str, Image.Image], target: Path) -> None:
    columns = 6
    rows = (len(sprites_by_id) + columns - 1) // columns
    card_width, card_height, gutter, outer, label_height = 230, 238, 12, 14, 24
    sheet = Image.new(
        "RGBA",
        (outer * 2 + columns * card_width + (columns - 1) * gutter,
         outer * 2 + rows * card_height + (rows - 1) * gutter),
        (28, 27, 30, 255),
    )
    draw = ImageDraw.Draw(sheet)
    font = ImageFont.load_default()
    for index, (visual_id, sprite) in enumerate(sprites_by_id.items()):
        row, column = divmod(index, columns)
        x = outer + column * (card_width + gutter)
        y = outer + row * (card_height + gutter)
        draw.rectangle((x, y, x + card_width - 1, y + card_height - 1), fill=(37, 36, 39, 255), outline=(104, 87, 60, 255))
        art_box = (x + 8, y + 5, x + card_width - 8, y + card_height - label_height - 4)
        thumbnail = sprite.copy()
        thumbnail.thumbnail((art_box[2] - art_box[0], art_box[3] - art_box[1]), Image.Resampling.NEAREST)
        sheet.alpha_composite(thumbnail, (art_box[0] + (art_box[2] - art_box[0] - thumbnail.width) // 2,
                                          art_box[1] + (art_box[3] - art_box[1] - thumbnail.height) // 2))
        draw.text((x + 6, y + card_height - label_height + 3), visual_id, font=font, fill=(238, 220, 181, 255))
    target.parent.mkdir(parents=True, exist_ok=True)
    sheet.convert("RGB").save(target, optimize=True)


def alpha_bounds(image: Image.Image) -> tuple[int, int, int, int]:
    return image.getchannel("A").point(lambda value: 255 if value > 8 else 0).getbbox() or (0, 0, 0, 0)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source-dir", type=Path, default=DEFAULT_SOURCE_DIR)
    parser.add_argument("--output-dir", type=Path, default=DEFAULT_OUTPUT_DIR)
    parser.add_argument("--install", action="store_true", help="Copy the processed sprites over the registered game PNGs.")
    args = parser.parse_args()
    args.source_dir = args.source_dir.resolve()
    args.output_dir = args.output_dir.resolve()
    args.output_dir.mkdir(parents=True, exist_ok=True)

    manifest_path = args.output_dir / "manifest.csv"
    contact_path = args.output_dir / "enemy-contact-sheet.png"
    sprites_by_id: dict[str, Image.Image] = {}
    rows: list[dict[str, str | int]] = []

    for atlas_index, ids in enumerate(SPRITE_IDS, start=1):
        source_path = args.source_dir / f"source-atlas-{atlas_index:02d}.png"
        with Image.open(source_path) as opened:
            source = opened.convert("RGBA")
        if source.size != (SOURCE_SIZE, SOURCE_SIZE):
            raise ValueError(f"{source_path} must be {SOURCE_SIZE}x{SOURCE_SIZE}, received {source.size}")
        atlas_sprites: list[Image.Image] = []
        for index, visual_id in enumerate(ids):
            row, column = divmod(index, GRID_SIZE)
            sprite = crop_sprite(source, row, column)
            sprites_by_id[visual_id] = sprite
            atlas_sprites.append(sprite)
            bounds = alpha_bounds(sprite)
            rows.append({
                "visual_id": visual_id,
                "source_atlas": source_path.relative_to(ROOT).as_posix(),
                "source_cell": f"{row + 1},{column + 1}",
                "output": f"public/assets/maze/enemies/{visual_id}.png",
                "width": CELL_SIZE,
                "height": CELL_SIZE,
                "alpha_left": bounds[0],
                "alpha_top": bounds[1],
                "alpha_right": bounds[2],
                "alpha_bottom": bounds[3],
                "consumer": "data/assetRegistry.ts -> AssetManager.enemyTexture -> SceneRenderer static sprite/corpse",
            })
        make_padded_atlas(atlas_sprites).save(args.output_dir / f"padded-atlas-{atlas_index:02d}.png", optimize=True)

    for visual_id, sprite in sprites_by_id.items():
        if args.install:
            ASSET_DIR.mkdir(parents=True, exist_ok=True)
            sprite.save(ASSET_DIR / f"{visual_id}.png", optimize=True)
        else:
            sprite.save(args.output_dir / f"{visual_id}.png", optimize=True)

    make_contact_sheet(sprites_by_id, contact_path)
    with manifest_path.open("w", newline="", encoding="utf-8") as handle:
        writer = csv.DictWriter(handle, fieldnames=rows[0].keys(), lineterminator="\n")
        writer.writeheader()
        writer.writerows(rows)

    action = "installed" if args.install else "previewed; no game assets changed"
    print(f"{action}: {len(sprites_by_id)} static enemy sprites; {CELL_SIZE}x{CELL_SIZE} PNGs; alpha cutoff {ALPHA_CUTOFF}; {ATLAS_GUTTER}px atlas gutters")
    print(f"contact sheet: {contact_path.relative_to(ROOT)}")
    print(f"manifest: {manifest_path.relative_to(ROOT)}")


if __name__ == "__main__":
    main()
