#!/usr/bin/env python3
"""Rebuild the six handcrafted AB-PLAY02 transparent item sprites and review sheet."""

from __future__ import annotations

import csv
import hashlib
import math
import random
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont


ROOT = Path(__file__).resolve().parents[1]
CELL = 128
ASSET_DIR = ROOT / "public/assets/maze/items/polyomino"
EVIDENCE_DIR = ROOT / "docs/evidence/AB_PLAY02"

INK = (37, 26, 21, 255)
INK_SOFT = (59, 39, 29, 255)
BRONZE_DARK = (83, 49, 30, 255)
BRONZE = (130, 78, 43, 255)
BRONZE_MID = (166, 102, 55, 255)
BRONZE_LIGHT = (202, 142, 79, 255)
GOLD = (226, 182, 112, 255)
GOLD_LIT = (244, 213, 157, 255)
STONE = (189, 169, 130, 255)
IVORY = (225, 211, 177, 255)
IVORY_LIGHT = (244, 233, 204, 255)
OLIVE_DARK = (53, 67, 38, 255)
OLIVE = (91, 117, 57, 255)
OLIVE_LIGHT = (139, 163, 83, 255)
POISON = (89, 139, 65, 255)
POISON_LIGHT = (153, 194, 83, 255)


def canvas(cols: int, rows: int) -> Image.Image:
    return Image.new("RGBA", (CELL * cols, CELL * rows), (0, 0, 0, 0))


def polygon(draw: ImageDraw.ImageDraw, points, fill) -> None:
    draw.polygon(points, fill=fill)


def line(draw: ImageDraw.ImageDraw, points, fill, width: int) -> None:
    draw.line(points, fill=fill, width=width, joint="curve")


def outlined_polygon(draw: ImageDraw.ImageDraw, points, fill, outline=INK, width=5) -> None:
    draw.polygon(points, fill=fill)
    draw.line([*points, points[0]], fill=outline, width=width, joint="curve")


def grain(image: Image.Image, bounds, seed: int, count: int, colors, sizes=((4, 4), (6, 4), (4, 8))) -> None:
    rng = random.Random(seed)
    alpha = image.getchannel("A")
    draw = ImageDraw.Draw(image)
    left, top, right, bottom = bounds
    pixels = image.load()
    for _ in range(count):
        width, height = rng.choice(sizes)
        x = rng.randrange(left, max(left + 1, right - width + 1))
        y = rng.randrange(top, max(top + 1, bottom - height + 1))
        region = alpha.crop((x, y, x + width, y + height))
        if region.size == (width, height) and region.getextrema()[0] > 0:
            color = rng.choice(colors)
            for py in range(y, y + height):
                for px in range(x, x + width):
                    if alpha.getpixel((px, py)) > 0:
                        pixels[px, py] = color


def draw_kopis() -> Image.Image:
    image = canvas(1, 2)
    d = ImageDraw.Draw(image)
    # Broad forward-curved blade: the belly bends right while the spine returns to a hooked tip.
    blade = [(66, 211), (57, 199), (60, 183), (69, 165), (80, 146), (91, 127), (101, 107),
             (107, 88), (105, 70), (98, 53), (86, 38), (71, 26), (63, 18), (77, 20),
             (94, 31), (108, 48), (118, 68), (122, 90), (118, 112), (108, 135),
             (96, 158), (84, 179), (78, 196), (82, 207), (92, 213), (86, 220)]
    outlined_polygon(d, blade, BRONZE_MID, width=7)
    polygon(d, [(70, 202), (67, 193), (75, 171), (87, 150), (99, 128), (110, 105),
                (114, 87), (111, 69), (102, 52), (91, 39), (78, 29), (92, 37),
                (106, 51), (114, 70), (117, 90), (113, 109), (103, 132),
                (91, 154), (79, 177), (73, 194)], BRONZE_LIGHT)
    # Single bright cutting edge and a darker spine distinguish the kopis from the straight xiphos.
    line(d, [(117, 85), (112, 108), (102, 130), (90, 153), (79, 175), (72, 193)], GOLD_LIT, 5)
    line(d, [(66, 192), (76, 169), (88, 147), (99, 124), (108, 101)], BRONZE_DARK, 4)
    line(d, [(97, 48), (104, 61), (108, 76), (109, 89)], STONE, 4)
    # Scraped bronze planes and small engraved cuts, kept inside the blade silhouette.
    polygon(d, [(79, 93), (86, 88), (89, 97), (83, 105)], GOLD)
    polygon(d, [(91, 118), (98, 112), (96, 123), (90, 131)], BRONZE_DARK)
    polygon(d, [(76, 146), (84, 139), (83, 149), (77, 157)], GOLD_LIT)
    line(d, [(72, 179), (81, 166), (87, 156)], STONE, 3)
    grain(image, (70, 46, 114, 188), 21201, 36, [BRONZE_DARK, GOLD, STONE], ((4, 4), (6, 4)))
    # Guard, leather-wrapped grip and pommel form one transparent sprite with no ground shadow.
    outlined_polygon(d, [(47, 205), (55, 201), (64, 207), (81, 207), (91, 202),
                         (99, 207), (95, 216), (84, 220), (61, 218), (51, 215)], GOLD, width=5)
    line(d, [(57, 211), (87, 211)], GOLD_LIT, 3)
    outlined_polygon(d, [(63, 216), (83, 216), (87, 235), (81, 245), (65, 245), (59, 236)], BRONZE_DARK, width=5)
    for y in (222, 229, 236):
        line(d, [(63, y), (83, y - 3)], BRONZE_LIGHT, 4)
    outlined_polygon(d, [(62, 244), (83, 244), (89, 252), (72, 256), (58, 251)], BRONZE, width=4)
    d.ellipse((68, 246, 79, 253), fill=GOLD_LIT, outline=INK_SOFT, width=2)
    shifted = canvas(1, 2)
    shifted.alpha_composite(image.crop((8, 8, image.width, image.height)), (0, 0))
    return shifted


def draw_xiphos() -> Image.Image:
    image = canvas(1, 3)
    d = ImageDraw.Draw(image)
    blade = [(60, 18), (68, 18), (68, 34), (76, 34), (76, 54), (84, 54), (84, 78),
             (92, 78), (92, 106), (100, 130), (100, 166), (92, 166), (92, 190),
             (84, 190), (84, 212), (76, 212), (76, 232), (68, 232), (68, 248),
             (60, 248), (60, 232), (52, 232), (52, 212), (44, 212), (44, 190),
             (36, 190), (36, 166), (28, 166), (28, 130), (36, 106), (36, 78),
             (44, 78), (44, 54), (52, 54), (52, 34), (60, 34)]
    outlined_polygon(d, blade, BRONZE_MID, width=7)
    # Long straight central ridge; stepped light and dark planes give the blade volume.
    polygon(d, [(62, 31), (66, 31), (66, 54), (73, 54), (73, 78), (81, 78), (81, 106),
                (89, 132), (89, 161), (81, 161), (81, 185), (73, 185), (73, 207),
                (66, 207), (66, 231), (62, 231), (62, 207), (55, 207), (55, 185),
                (47, 185), (47, 161), (39, 161), (39, 132), (47, 106), (47, 78),
                (55, 78), (55, 54), (62, 54)], BRONZE_LIGHT)
    polygon(d, [(62, 37), (66, 37), (66, 62), (73, 62), (73, 91), (80, 91), (80, 125),
                (74, 148), (68, 178), (66, 222), (62, 238), (60, 222), (58, 178),
                (52, 148), (46, 125), (46, 91), (53, 91), (53, 62), (60, 62)], GOLD_LIT)
    line(d, [(64, 43), (64, 218)], IVORY_LIGHT, 4)
    line(d, [(38, 134), (46, 134), (52, 145)], STONE, 4)
    line(d, [(90, 134), (82, 134), (76, 145)], BRONZE_DARK, 4)
    # A pair of weathered leaf-shaped notches and a restrained bronze maker's mark.
    polygon(d, [(42, 107), (49, 102), (52, 112), (47, 118)], BRONZE_DARK)
    polygon(d, [(85, 108), (91, 101), (94, 111), (88, 119)], GOLD)
    d.rectangle((58, 174, 69, 181), fill=BRONZE_MID)
    line(d, [(58, 177), (69, 177)], GOLD_LIT, 3)
    grain(image, (36, 72, 94, 202), 21613, 52, [BRONZE_DARK, GOLD, STONE], ((4, 4), (8, 4), (4, 8)))
    # Crossguard, ribbed leather grip, and disk pommel.
    outlined_polygon(d, [(34, 245), (44, 241), (55, 249), (73, 249), (84, 241), (95, 245),
                         (91, 257), (78, 264), (51, 264), (38, 257)], GOLD, width=6)
    line(d, [(44, 251), (84, 251)], GOLD_LIT, 3)
    outlined_polygon(d, [(54, 261), (74, 261), (79, 284), (75, 326), (68, 339),
                         (60, 339), (53, 326), (49, 284)], BRONZE_DARK, width=5)
    polygon(d, [(57, 267), (71, 267), (74, 284), (70, 326), (64, 333), (58, 326), (54, 284)], BRONZE)
    for y in (276, 287, 298, 309, 320):
        line(d, [(53, y), (74, y - 3)], BRONZE_LIGHT, 4)
    outlined_polygon(d, [(52, 336), (76, 336), (84, 350), (72, 360), (56, 356), (48, 348)], BRONZE_MID, width=5)
    d.ellipse((59, 341, 74, 353), fill=GOLD, outline=INK_SOFT, width=3)
    d.rectangle((63, 344, 69, 349), fill=BRONZE_DARK)
    return image


def draw_venom_fang() -> Image.Image:
    image = canvas(1, 2)
    d = ImageDraw.Draw(image)
    tooth = [(36, 14), (64, 11), (88, 20), (99, 35), (99, 54), (90, 73), (79, 92),
             (68, 110), (60, 130), (55, 152), (50, 177), (44, 200), (37, 222),
             (28, 236), (22, 226), (24, 204), (29, 182), (32, 160), (36, 139),
             (36, 119), (31, 99), (24, 79), (18, 57), (18, 37), (23, 23)]
    outlined_polygon(d, tooth, IVORY, width=6)
    polygon(d, [(35, 20), (63, 17), (83, 24), (93, 37), (93, 53), (84, 71),
                (74, 90), (63, 109), (55, 130), (49, 153), (43, 178),
                (36, 203), (29, 222), (28, 200), (34, 177), (39, 153),
                (44, 131), (45, 111), (40, 91), (32, 72), (25, 54),
                (24, 39), (28, 27)], STONE)
    polygon(d, [(33, 25), (55, 20), (73, 27), (84, 39), (82, 55), (72, 71),
                (61, 89), (54, 109), (47, 133), (42, 157), (36, 181),
                (30, 203), (34, 169), (39, 143), (42, 119), (40, 96),
                (32, 76), (27, 56), (27, 40)], IVORY_LIGHT)
    line(d, [(31, 47), (38, 61), (41, 77), (39, 92)], GOLD_LIT, 4)
    line(d, [(81, 44), (75, 57), (69, 67)], BRONZE_LIGHT, 4)
    # Old tooth rings and porous pitting distinguish bone from metal.
    for box in ((26, 31, 38, 36), (71, 31, 83, 36), (27, 43, 35, 47)):
        d.rectangle(box, fill=BRONZE_DARK)
    d.rectangle((30, 31, 37, 33), fill=GOLD)
    d.rectangle((72, 32, 79, 34), fill=GOLD)
    d.rectangle((53, 78, 57, 82), fill=BRONZE_DARK)
    d.rectangle((46, 101, 50, 106), fill=BRONZE_LIGHT)
    d.rectangle((42, 122, 46, 126), fill=BRONZE_DARK)
    d.rectangle((35, 148, 39, 152), fill=GOLD)
    # Toxic green veins and a small weighted venom bead at the hooked tip.
    line(d, [(79, 74), (70, 88), (61, 103), (56, 119)], POISON, 5)
    line(d, [(75, 80), (67, 91), (62, 101)], POISON_LIGHT, 3)
    line(d, [(31, 173), (34, 192), (33, 208)], POISON, 4)
    d.polygon([(30, 217), (38, 221), (42, 231), (37, 242), (29, 247), (22, 240), (21, 230)], fill=OLIVE_DARK)
    d.polygon([(30, 222), (36, 225), (38, 233), (33, 239), (27, 237), (25, 231)], fill=POISON)
    d.rectangle((29, 225, 33, 228), fill=POISON_LIGHT)
    grain(image, (23, 26, 94, 191), 21623, 24, [BRONZE_DARK, GOLD, STONE], ((4, 4), (4, 8)))
    return image


def draw_aspis() -> Image.Image:
    image = canvas(2, 2)
    d = ImageDraw.Draw(image)
    # Layered round aspis: a forged rim, weathered hide face, and a raised central boss.
    d.ellipse((17, 11, 239, 244), fill=INK)
    d.ellipse((22, 16, 234, 238), fill=BRONZE_DARK, outline=GOLD, width=5)
    d.ellipse((31, 25, 225, 229), fill=BRONZE_MID, outline=BRONZE_LIGHT, width=6)
    d.ellipse((41, 35, 215, 219), fill=(119, 72, 42, 255), outline=INK_SOFT, width=5)
    d.ellipse((48, 42, 208, 212), fill=(145, 91, 51, 255), outline=GOLD, width=4)
    # Upper-left hammered planes and lower-right age patina; all pigment remains on the shield.
    polygon(d, [(49, 74), (68, 47), (103, 39), (91, 67), (74, 90), (54, 105)], BRONZE_LIGHT)
    polygon(d, [(150, 178), (185, 149), (205, 157), (194, 193), (164, 209)], BRONZE_DARK)
    polygon(d, [(52, 118), (67, 108), (78, 119), (65, 131)], GOLD)
    polygon(d, [(188, 98), (202, 106), (194, 120), (183, 112)], BRONZE)
    # Twelve rivets in the rim with small individual highlights.
    for angle in range(-90, 270, 30):
        rad = math.radians(angle)
        cx = round(128 + math.cos(rad) * 101)
        cy = round(128 + math.sin(rad) * 101)
        d.ellipse((cx - 7, cy - 7, cx + 7, cy + 7), fill=INK_SOFT, outline=GOLD_LIT, width=3)
        d.rectangle((cx - 2, cy - 4, cx + 1, cy - 1), fill=GOLD_LIT)
    # Short meander bars echo the Minoan props without painting a tile frame.
    for x in (66, 88, 168, 190):
        d.rectangle((x, 52, x + 8, 58), fill=GOLD)
        d.rectangle((x, 58, x + 5, 64), fill=GOLD)
        d.rectangle((x + 5, 61, x + 11, 67), fill=GOLD)
    for y in (72, 164):
        d.rectangle((51, y, 57, y + 8), fill=GOLD)
        d.rectangle((57, y + 5, 64, y + 11), fill=GOLD)
        d.rectangle((61, y + 11, 67, y + 17), fill=GOLD)
    # Raised central boss and a compact lambda mark.
    d.ellipse((81, 79, 175, 175), fill=INK, outline=GOLD, width=4)
    d.ellipse((87, 85, 169, 169), fill=BRONZE_LIGHT, outline=BRONZE_DARK, width=5)
    d.ellipse((98, 96, 158, 158), fill=BRONZE, outline=GOLD_LIT, width=4)
    line(d, [(113, 145), (128, 111), (143, 145)], GOLD_LIT, 10)
    line(d, [(113, 145), (143, 145)], GOLD, 7)
    d.ellipse((122, 97, 134, 109), fill=IVORY_LIGHT, outline=INK_SOFT, width=2)
    grain(image, (38, 40, 219, 220), 21731, 72, [BRONZE_DARK, GOLD, STONE], ((4, 4), (7, 4), (4, 7)))
    return image


def draw_flask() -> Image.Image:
    image = canvas(1, 1)
    d = ImageDraw.Draw(image)
    bottle = [(47, 12), (81, 12), (81, 20), (75, 20), (75, 34), (88, 40),
              (99, 52), (103, 75), (101, 99), (91, 112), (78, 119), (48, 119),
              (35, 112), (25, 99), (23, 75), (27, 52), (38, 40), (53, 34),
              (53, 20), (47, 20)]
    outlined_polygon(d, bottle, BRONZE_DARK, width=5)
    polygon(d, [(51, 18), (77, 18), (77, 28), (72, 28), (72, 39), (87, 46),
                (95, 56), (98, 78), (96, 96), (87, 106), (76, 112), (50, 112),
                (39, 106), (31, 96), (29, 77), (33, 57), (42, 47), (57, 40),
                (57, 28), (51, 28)], BRONZE_MID)
    # Cork, neck rings, and ceramic shoulder band.
    d.rectangle((51, 5, 78, 17), fill=INK_SOFT, outline=INK, width=3)
    d.rectangle((55, 7, 73, 13), fill=GOLD)
    d.rectangle((48, 30, 81, 37), fill=BRONZE_DARK)
    d.rectangle((51, 31, 78, 34), fill=GOLD_LIT)
    # Honey-amber contents and a crisp glass highlight on the left shoulder.
    polygon(d, [(32, 78), (47, 83), (64, 85), (82, 82), (96, 77), (96, 95),
                (87, 106), (76, 112), (50, 112), (39, 106), (31, 96)], (169, 93, 40, 255))
    polygon(d, [(36, 83), (48, 88), (63, 90), (77, 88), (90, 83), (88, 95),
                (78, 103), (51, 103), (41, 97)], (211, 139, 58, 255))
    line(d, [(37, 55), (34, 73), (35, 91)], GOLD_LIT, 5)
    line(d, [(44, 48), (51, 44), (59, 41)], STONE, 3)
    d.rectangle((39, 60, 43, 67), fill=IVORY_LIGHT)
    d.rectangle((41, 73, 45, 79), fill=GOLD_LIT)
    # A tiny laurel seal and ceramic scoring give the one-cell item a readable focal point.
    d.ellipse((51, 55, 79, 79), fill=BRONZE_DARK, outline=GOLD, width=3)
    d.ellipse((57, 60, 73, 75), fill=OLIVE_DARK, outline=OLIVE_LIGHT, width=2)
    line(d, [(62, 72), (66, 65), (70, 61)], OLIVE_LIGHT, 3)
    for x, y in ((60, 66), (66, 62), (69, 68)):
        d.rectangle((x, y, x + 3, y + 3), fill=GOLD_LIT)
    for y in (108, 113):
        line(d, [(49, y), (77, y)], BRONZE_LIGHT, 2)
    grain(image, (29, 43, 98, 109), 21813, 16, [BRONZE_DARK, GOLD, STONE], ((3, 3), (4, 4)))
    return image


def leaf(draw: ImageDraw.ImageDraw, base, tip, width: int, fill) -> None:
    bx, by = base
    tx, ty = tip
    dx, dy = tx - bx, ty - by
    length = max(1, math.hypot(dx, dy))
    nx, ny = -dy / length, dx / length
    mid_x, mid_y = bx + dx * 0.55, by + dy * 0.55
    pts = [base,
           (round(mid_x + nx * width), round(mid_y + ny * width)),
           (round(tx - dx * 0.18 + nx * width * 0.45), round(ty - dy * 0.18 + ny * width * 0.45)),
           tip,
           (round(tx - dx * 0.18 - nx * width * 0.45), round(ty - dy * 0.18 - ny * width * 0.45)),
           (round(mid_x - nx * width), round(mid_y - ny * width))]
    draw.polygon(pts, fill=INK_SOFT)
    inset = [(round(x * 0.94 + bx * 0.06), round(y * 0.94 + by * 0.06)) for x, y in pts]
    draw.polygon(inset, fill=fill)
    draw.line([base, tip], fill=GOLD_LIT if fill in (OLIVE_LIGHT, POISON_LIGHT) else BRONZE_LIGHT, width=2)
    vx, vy = round(bx + dx * 0.62), round(by + dy * 0.62)
    draw.rectangle((vx - 1, vy - 1, vx + 1, vy + 1), fill=IVORY)


def draw_laurel() -> Image.Image:
    image = canvas(2, 2)
    d = ImageDraw.Draw(image)
    # The living branch follows the canonical L: upper two cells, then the lower-right cell.
    stem = [(25, 65), (52, 59), (80, 57), (109, 59), (137, 63), (164, 69), (188, 78),
            (195, 103), (198, 132), (200, 162), (204, 191), (211, 221)]
    line(d, stem, OLIVE_DARK, 11)
    line(d, stem, BRONZE_DARK, 6)
    line(d, [(27, 61), (54, 55), (81, 53), (109, 55), (137, 59), (164, 65)], GOLD, 2)
    # Alternating spear-shaped leaves along the horizontal branch stay within row zero.
    horizontal_nodes = [(34, 63), (58, 58), (82, 57), (107, 59), (132, 62), (156, 67), (178, 73)]
    for index, (x, y) in enumerate(horizontal_nodes):
        if index % 2 == 0:
            leaf(d, (x, y), (x - 20, max(8, y - 35)), 11, OLIVE_LIGHT)
            leaf(d, (x + 5, y + 1), (min(251, x + 24), min(117, y + 34)), 9, OLIVE)
        else:
            leaf(d, (x, y), (min(250, x + 18), max(8, y - 35)), 10, OLIVE)
            leaf(d, (x - 4, y + 2), (max(5, x - 23), min(119, y + 34)), 9, OLIVE_LIGHT)
    # Upright leaves on the turning bough remain to the right of the L's empty lower-left cell.
    vertical_nodes = [(191, 87), (195, 111), (198, 137), (201, 164), (205, 191), (209, 215)]
    for index, (x, y) in enumerate(vertical_nodes):
        if index % 2 == 0:
            leaf(d, (x, y), (max(133, x - 35), max(80, y - 15)), 11, OLIVE_LIGHT)
            leaf(d, (x + 2, y + 3), (min(250, x + 34), min(250, y + 24)), 10, OLIVE)
        else:
            leaf(d, (x, y), (max(133, x - 36), min(250, y + 19)), 10, OLIVE)
            leaf(d, (x + 1, y - 3), (min(250, x + 34), max(78, y - 28)), 9, OLIVE_LIGHT)
    # A small honey-gold votive bead at the bend and a few olive highlights.
    d.ellipse((176, 61, 198, 84), fill=BRONZE_DARK, outline=GOLD, width=3)
    d.ellipse((182, 66, 192, 76), fill=GOLD_LIT, outline=OLIVE_DARK, width=2)
    d.rectangle((185, 69, 189, 73), fill=IVORY_LIGHT)
    for x, y in ((47, 35), (91, 39), (147, 43), (226, 122), (229, 178), (226, 226)):
        d.rectangle((x, y, x + 3, y + 3), fill=GOLD_LIT)
    return image


ASSETS = [
    ("bronze_kopis", "bronze-kopis.png", (1, 2), "Hand-painted pixel clusters; curved Kopis silhouette referenced from the repo's R2B Bloodletting Kopis sprite." , draw_kopis),
    ("bronze_xiphos", "bronze-xiphos.png", (1, 3), "Original straight leaf-blade Xiphos; local pixel-art drawing informed by the repo's Xiphos world sprite." , draw_xiphos),
    ("r2b_venom_fang", "venom-fang.png", (1, 2), "Original bone-and-poison sprite; palette and tooth motif referenced from the repo's R2B Venom Fang preview." , draw_venom_fang),
    ("bronze_aspis", "bronze-aspis.png", (2, 2), "Original Minoan round shield sprite; material palette and silhouette referenced from the repo's transparent Aspis hand sprite and Static Art prop sheet." , draw_aspis),
    ("ambrosia_flask", "ambrosia-flask.png", (1, 1), "Original honey-glass flask sprite; material palette referenced from the repo's Ambrosia Flask preview and Amphora prop." , draw_flask),
    ("r2b_purifying_laurel", "purifying-laurel.png", (2, 2), "Original laurel bough composed only on the canonical L footprint; leaf palette referenced from the repo's Purifying Laurel preview." , draw_laurel),
]


def checker(draw: ImageDraw.ImageDraw, box, size=16) -> None:
    left, top, right, bottom = box
    colors = ((37, 42, 42, 255), (52, 58, 57, 255))
    for y in range(top, bottom, size):
        for x in range(left, right, size):
            draw.rectangle((x, y, min(right - 1, x + size - 1), min(bottom - 1, y + size - 1)),
                           fill=colors[((x - left) // size + (y - top) // size) % 2])


def contact_sheet(records) -> Image.Image:
    panel_w, panel_h, padding, label_h = 238, 438, 16, 56
    sheet = Image.new("RGBA", (panel_w * 3 + padding * 4, panel_h * 2 + padding * 3 + 44), (20, 24, 22, 255))
    d = ImageDraw.Draw(sheet)
    try:
        font = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf", 14)
        small = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf", 11)
    except OSError:
        font = ImageFont.load_default()
        small = font
    d.text((padding, 10), "AB-PLAY02 · TRANSPARENT ITEM PIXEL ART · 128 PX / CELL", fill=(231, 213, 174, 255), font=font)
    for index, record in enumerate(records):
        row, col = divmod(index, 3)
        left = padding + col * (panel_w + padding)
        top = 42 + padding + row * (panel_h + padding)
        art_bottom = top + panel_h - label_h
        checker(d, (left, top, left + panel_w, art_bottom))
        sprite = Image.open(record["path"]).convert("RGBA")
        max_w, max_h = panel_w - 26, panel_h - label_h - 24
        scale = min(max_w / sprite.width, max_h / sprite.height)
        size = (max(1, round(sprite.width * scale)), max(1, round(sprite.height * scale)))
        sprite = sprite.resize(size, Image.Resampling.NEAREST)
        x = left + (panel_w - sprite.width) // 2
        y = top + (art_bottom - top - sprite.height) // 2
        sheet.alpha_composite(sprite, (x, y))
        name = record["id"].replace("_", " ").title()
        d.text((left, art_bottom + 7), name, fill=(244, 221, 174, 255), font=font)
        fp = f"{record['footprint'][0]}×{record['footprint'][1]} · {record['width']}×{record['height']} px"
        d.text((left, art_bottom + 28), fp, fill=(180, 188, 168, 255), font=small)
    return sheet.convert("RGB")


def validate(image: Image.Image, expected_size, item_id: str) -> None:
    if image.mode != "RGBA" or image.size != expected_size:
        raise ValueError(f"{item_id}: expected RGBA {expected_size}, got {image.mode} {image.size}.")
    alpha = image.getchannel("A")
    if alpha.getbbox() is None:
        raise ValueError(f"{item_id}: transparent sprite has no visible pixels.")
    # Every sprite must retain clear transparent space outside its silhouette.
    border = Image.new("L", image.size, 0)
    border_draw = ImageDraw.Draw(border)
    border_draw.rectangle((0, 0, image.width - 1, image.height - 1), outline=255, width=4)
    if Image.composite(alpha, Image.new("L", image.size, 0), border).getbbox() is not None:
        raise ValueError(f"{item_id}: sprite touches the canvas edge; expected a transparent crop margin.")
    if item_id == "r2b_purifying_laurel":
        empty_cell = alpha.crop((0, CELL, CELL, CELL * 2))
        occupied_cells = [alpha.crop(box) for box in (
            (0, 0, CELL, CELL), (CELL, 0, CELL * 2, CELL), (CELL, CELL, CELL * 2, CELL * 2),
        )]
        if empty_cell.getbbox() is not None or any(cell.getbbox() is None for cell in occupied_cells):
            raise ValueError("purifying_laurel: the lower-left L-shape cutout must stay transparent.")


def main() -> None:
    ASSET_DIR.mkdir(parents=True, exist_ok=True)
    EVIDENCE_DIR.mkdir(parents=True, exist_ok=True)
    records = []
    for item_id, filename, footprint, source, draw_sprite in ASSETS:
        image = draw_sprite()
        expected = (CELL * footprint[0], CELL * footprint[1])
        validate(image, expected, item_id)
        path = ASSET_DIR / filename
        image.save(path, format="PNG", optimize=True)
        digest = hashlib.sha256(path.read_bytes()).hexdigest()
        records.append({
            "id": item_id,
            "filename": filename,
            "footprint": footprint,
            "width": expected[0],
            "height": expected[1],
            "source": source,
            "path": path,
            "sha256": digest,
        })

    manifest = EVIDENCE_DIR / "item-art-manifest.csv"
    with manifest.open("w", newline="", encoding="utf-8") as file:
        writer = csv.writer(file, lineterminator="\n")
        writer.writerow(["item_id", "file", "footprint_cells", "png_dimensions", "source_and_form", "sha256"])
        for record in records:
            writer.writerow([
                record["id"], record["filename"], f"{record['footprint'][0]}x{record['footprint'][1]}",
                f"{record['width']}x{record['height']}", record["source"], record["sha256"],
            ])

    sheet = contact_sheet(records)
    sheet.save(EVIDENCE_DIR / "item-art-contact-sheet.png", optimize=True)
    print(f"Generated {len(records)} transparent sprites at {ASSET_DIR}")
    print(f"Review sheet: {EVIDENCE_DIR / 'item-art-contact-sheet.png'}")
    for record in records:
        print(f"{record['id']}: {record['width']}x{record['height']} RGBA, alpha verified, sha256 {record['sha256']}")


if __name__ == "__main__":
    main()
