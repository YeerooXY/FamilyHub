"""Reads one product page of Auchan's online shop (28 Dec 2026): barcode, name, pack, price, photo and category.

The family wanted ordinary foods with a name, a price and a photo, and the price tracker follows only 160 groups. What is
read stays in the server's own database for this household; none of it belongs in the public code or its tests."""
import json
import re

HOST = "https://auchan.hu/"
PICTURES = "https://ahuazurewebblob0-d2geauehc9ekc7ey.z01.azurefd.net/auchan/cache/"


def _product(data):
    """The page's own product from its data block, where every value is the number of another entry."""
    def at(index):
        return data[index] if isinstance(index, int) and not isinstance(index, bool) and 0 <= index < len(data) else None

    def whole(index, depth=0):
        value = at(index)
        if depth > 4:
            return None
        if isinstance(value, dict):
            return {key: whole(entry, depth + 1) for key, entry in value.items()}
        return [whole(entry, depth + 1) for entry in value[:5]] if isinstance(value, list) else value

    for entry in data:
        if isinstance(entry, dict) and "eanCode" in entry and "packageInfo" in entry:
            return {key: whole(entry.get(key)) for key in ("sku", "name", "brandName", "eanCode", "unit", "price", "packageInfo", "loose", "media", "cartInfo")}
    return None


def read_page(html):
    """{sku, code, name, path, trail, pack, unit, loose, price, was, picture}, or None when the page shows no product with a price."""
    blocks = re.findall(r"<script[^>]*>(\[.*?\])</script>", html, re.S)
    facts = [json.loads(block) for block in re.findall(r"<script[^>]*ld\+json[^>]*>(\{.*?\})</script>", html, re.S)]
    crumbs = next((fact["itemListElement"] for fact in facts if fact.get("@type") == "BreadcrumbList"), [])
    product = _product(json.loads(max(blocks, key=len))) if blocks else None
    if not product or not product["sku"] or not product["name"] or not product["price"]:
        return None
    groups = [crumb for crumb in crumbs if re.search(r"\.c-\d+$", crumb.get("item", ""))]
    path = groups[-1]["item"].removeprefix(HOST + "shop/") if groups else ""
    price, usual = product["price"]["grossDiscounted"], product["price"]["gross"]
    info, loose = product["packageInfo"] or {}, bool((product["loose"] or {}).get("loose"))
    unit, pack = (info.get("packageUnit") or product["unit"] or "db").lower(), info.get("packageSize") or 1
    if not price or price <= 0 or pack <= 0:
        return None
    picture = (product["media"] or {}).get("listImage") or ""
    return {"sku": str(product["sku"]), "code": str(product["eanCode"] or ""), "name": " ".join(product["name"].split()), "path": path,
            "trail": [crumb["name"] for crumb in groups], "pack": pack, "unit": unit, "loose": loose, "price": price,
            "each": ((info.get("unitPrice") or {}).get("grossDiscounted")), "was": usual if usual and usual > price else None,
            "picture": picture if picture.startswith(PICTURES) else "", "sold": (product["cartInfo"] or {}).get("availability") == "available"}
