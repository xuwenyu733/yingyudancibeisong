// Only use bundled art for the matching presets. New catalogue entries get a generic badge.
export function shopArt(id: string): string {
  switch (id) {
    case "sofa-left": return "/static/illustrations/sofa.svg";
    case "table-center": return "/static/illustrations/tea-table.svg";
    case "lamp-night": return "/static/illustrations/nightlight.svg";
    case "outfit-pink": return "/static/illustrations/fur-pink.svg";
    case "outfit-mint": return "/static/illustrations/fur-mint.svg";
    case "outfit-default": return "/static/illustrations/fur-default.svg";
    default: return "/static/illustrations/cabin.svg";
  }
}

// Earlier demo catalogues included internal notes in the two tint descriptions.
export function shopDescription(id: string, desc = ""): string {
  if (id === "outfit-pink" || id === "outfit-mint") {
    return desc.replace(/（占位换装[^）]*）/g, "").replace(/^仓鼠身体/, "伙伴毛色");
  }
  return desc;
}
