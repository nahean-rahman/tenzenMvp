// FICTIONAL seed data (docs/spec/11-sample-data.md, D-20). Categories, attributes and HS codes.
// Launch categories come from spec 01; sub-categories and attributes are inferred from spec 11 and spec 05 section 3.

export interface AttrDef {
  key: string;
  name: string;
  type: "text" | "number" | "select" | "multiselect" | "unit";
  options?: string[];
  unit?: string;
  required?: boolean;
  filterable?: boolean;
  showOnCard?: boolean;
}
export interface TopCategory {
  slug: string;
  name: string;
  icon: string;
  hsHint: string;
  subs: { slug: string; name: string }[];
  attrs: AttrDef[];
}

export const TOP_CATEGORIES: TopCategory[] = [
  {
    slug: "garments-textiles",
    name: "Garments & Textiles",
    icon: "shirt",
    hsHint: "Chapters 61, 62, 52",
    subs: [
      { slug: "knitwear", name: "Knitwear" },
      { slug: "denim", name: "Denim" },
      { slug: "fabrics", name: "Fabrics" },
    ],
    attrs: [
      { key: "fabric", name: "Fabric", type: "text", required: true, showOnCard: true },
      { key: "gsm", name: "Weight", type: "unit", unit: "GSM", filterable: true, showOnCard: true },
      {
        key: "fit",
        name: "Fit",
        type: "select",
        options: ["Regular", "Slim", "Relaxed"],
        filterable: true,
      },
      {
        key: "sizes",
        name: "Size range",
        type: "multiselect",
        options: ["S", "M", "L", "XL", "XXL"],
      },
    ],
  },
  {
    slug: "home-textiles",
    name: "Home Textiles",
    icon: "bed",
    hsHint: "Chapter 63",
    subs: [
      { slug: "bed-linen", name: "Bed Linen" },
      { slug: "towels", name: "Towels" },
      { slug: "cushion-covers", name: "Cushion Covers" },
    ],
    attrs: [
      {
        key: "thread_count",
        name: "Thread count",
        type: "number",
        filterable: true,
        showOnCard: true,
      },
      { key: "material", name: "Material", type: "text", required: true },
      {
        key: "size",
        name: "Size",
        type: "select",
        options: ["Single", "Double", "Queen", "King"],
        filterable: true,
      },
    ],
  },
  {
    slug: "jute-products",
    name: "Jute Products",
    icon: "shopping-bag",
    hsHint: "Chapters 53, 63",
    subs: [
      { slug: "jute-bags", name: "Jute Bags" },
      { slug: "hessian-fabric", name: "Hessian & Fabric" },
      { slug: "jute-yarn", name: "Jute Yarn" },
    ],
    attrs: [
      { key: "material", name: "Material", type: "text", required: true, showOnCard: true },
      { key: "gsm", name: "Weight", type: "unit", unit: "oz", filterable: true },
      { key: "size", name: "Size", type: "text", showOnCard: true },
      {
        key: "handle_type",
        name: "Handle type",
        type: "select",
        options: ["Jute rope", "Cotton web", "Self fabric"],
      },
      {
        key: "print",
        name: "Print",
        type: "select",
        options: ["None", "1 colour", "2 colour", "Full colour"],
        filterable: true,
      },
      {
        key: "lamination",
        name: "Lamination",
        type: "select",
        options: ["None", "Laminated"],
        filterable: true,
      },
    ],
  },
  {
    slug: "leather-goods",
    name: "Leather Goods",
    icon: "briefcase",
    hsHint: "Chapter 42",
    subs: [
      { slug: "wallets-belts", name: "Wallets & Belts" },
      { slug: "leather-bags", name: "Leather Bags" },
    ],
    attrs: [
      {
        key: "leather_type",
        name: "Leather type",
        type: "select",
        options: ["Full-grain", "Top-grain", "Split"],
        filterable: true,
        showOnCard: true,
      },
      { key: "lining", name: "Lining", type: "text" },
      {
        key: "colours",
        name: "Colours",
        type: "multiselect",
        options: ["Black", "Brown", "Tan", "Navy"],
      },
    ],
  },
  {
    slug: "footwear",
    name: "Footwear",
    icon: "footprints",
    hsHint: "Chapter 64",
    subs: [
      { slug: "leather-shoes", name: "Leather Shoes" },
      { slug: "casual-shoes", name: "Casual Shoes" },
    ],
    attrs: [
      { key: "upper", name: "Upper material", type: "text", required: true, showOnCard: true },
      {
        key: "sole",
        name: "Sole",
        type: "select",
        options: ["Rubber", "TPR", "Leather", "EVA"],
        filterable: true,
      },
      { key: "size_range", name: "Size range (EU)", type: "text" },
    ],
  },
  {
    slug: "handicrafts",
    name: "Handicrafts",
    icon: "sparkles",
    hsHint: "Chapters 46, 57, 63",
    subs: [
      { slug: "baskets-storage", name: "Baskets & Storage" },
      { slug: "kantha-throws", name: "Kantha & Throws" },
      { slug: "rugs-mats", name: "Rugs & Mats" },
    ],
    attrs: [
      { key: "material", name: "Material", type: "text", required: true, showOnCard: true },
      {
        key: "technique",
        name: "Technique",
        type: "select",
        options: ["Handwoven", "Hand-stitched", "Hand-knotted"],
        filterable: true,
      },
      { key: "dimensions", name: "Dimensions", type: "text", showOnCard: true },
    ],
  },
  {
    slug: "agro-products",
    name: "Agro-products",
    icon: "wheat",
    hsHint: "Chapters 09, 10, 19",
    subs: [
      { slug: "rice-grains", name: "Rice & Grains" },
      { slug: "spices", name: "Spices" },
    ],
    attrs: [
      { key: "variety", name: "Variety", type: "text", required: true, showOnCard: true },
      { key: "pack_size", name: "Pack size", type: "unit", unit: "kg", showOnCard: true },
      { key: "shelf_life", name: "Shelf life", type: "unit", unit: "months" },
    ],
  },
  {
    slug: "light-engineering",
    name: "Light Engineering",
    icon: "wrench",
    hsHint: "Chapters 73, 87",
    subs: [
      { slug: "bicycle-parts", name: "Bicycle Parts" },
      { slug: "fasteners", name: "Fasteners" },
      { slug: "castings", name: "Castings" },
    ],
    attrs: [
      { key: "material", name: "Material", type: "text", required: true, showOnCard: true },
      {
        key: "finish",
        name: "Finish",
        type: "select",
        options: ["Anodised", "Zinc plated", "Powder coated", "Raw"],
        filterable: true,
      },
      { key: "standard", name: "Standard", type: "text" },
    ],
  },
  {
    slug: "ceramics",
    name: "Ceramics",
    icon: "cup-soda",
    hsHint: "Chapter 69",
    subs: [
      { slug: "tableware", name: "Tableware" },
      { slug: "dinner-sets", name: "Dinner Sets" },
    ],
    attrs: [
      {
        key: "body",
        name: "Body",
        type: "select",
        options: ["Porcelain", "Stoneware", "Bone china"],
        filterable: true,
        showOnCard: true,
      },
      { key: "pieces", name: "Pieces per set", type: "number", showOnCard: true },
      { key: "dishwasher_safe", name: "Dishwasher safe", type: "select", options: ["Yes", "No"] },
    ],
  },
  {
    slug: "packaging",
    name: "Packaging",
    icon: "package",
    hsHint: "Chapter 48",
    subs: [
      { slug: "corrugated-cartons", name: "Corrugated Cartons" },
      { slug: "paper-bags", name: "Paper Bags" },
    ],
    attrs: [
      {
        key: "ply",
        name: "Ply",
        type: "select",
        options: ["3-ply", "5-ply", "7-ply"],
        filterable: true,
        showOnCard: true,
      },
      { key: "dimensions", name: "Dimensions", type: "text", showOnCard: true },
      {
        key: "print",
        name: "Print",
        type: "select",
        options: ["Plain", "1 colour", "Multi colour"],
      },
    ],
  },
  {
    slug: "furniture",
    name: "Furniture",
    icon: "armchair",
    hsHint: "Chapter 94",
    subs: [{ slug: "wooden-furniture", name: "Wooden Furniture" }],
    attrs: [
      {
        key: "wood",
        name: "Wood",
        type: "select",
        options: ["Teak", "Mahogany", "Sal", "Rain tree"],
        filterable: true,
        showOnCard: true,
      },
      { key: "seats", name: "Seats", type: "number", showOnCard: true },
      { key: "finish", name: "Finish", type: "text" },
    ],
  },
  {
    slug: "seafood-processed-food",
    name: "Seafood & Processed Food",
    icon: "fish",
    hsHint: "Chapters 03, 16",
    subs: [
      { slug: "frozen-shrimp", name: "Frozen Shrimp" },
      { slug: "crab", name: "Crab" },
    ],
    attrs: [
      { key: "species", name: "Species", type: "text", required: true, showOnCard: true },
      { key: "grade", name: "Grade / size", type: "text", showOnCard: true },
      {
        key: "form",
        name: "Form",
        type: "select",
        options: ["HOSO", "HLSO", "PUD", "PD"],
        filterable: true,
      },
      { key: "glaze", name: "Glaze", type: "unit", unit: "%" },
    ],
  },
];

export interface HsDef {
  code: string;
  level: "chapter" | "heading";
  description: string;
  parent?: string;
}
// Public Harmonized System references (chapters and the headings the sample products use).
export const HS_CODES: HsDef[] = [
  {
    code: "03",
    level: "chapter",
    description: "Fish and crustaceans, molluscs and other aquatic invertebrates",
  },
  { code: "09", level: "chapter", description: "Coffee, tea, mate and spices" },
  { code: "10", level: "chapter", description: "Cereals" },
  {
    code: "42",
    level: "chapter",
    description: "Articles of leather; handbags and similar containers",
  },
  {
    code: "46",
    level: "chapter",
    description: "Manufactures of straw, esparto or other plaiting materials; basketware",
  },
  {
    code: "48",
    level: "chapter",
    description: "Paper and paperboard; articles of paper pulp, paper or paperboard",
  },
  { code: "52", level: "chapter", description: "Cotton" },
  {
    code: "53",
    level: "chapter",
    description: "Other vegetable textile fibres; paper yarn and woven fabrics of paper yarn",
  },
  { code: "57", level: "chapter", description: "Carpets and other textile floor coverings" },
  {
    code: "61",
    level: "chapter",
    description: "Articles of apparel and clothing accessories, knitted or crocheted",
  },
  {
    code: "62",
    level: "chapter",
    description: "Articles of apparel and clothing accessories, not knitted or crocheted",
  },
  {
    code: "63",
    level: "chapter",
    description: "Other made-up textile articles; sets; worn clothing",
  },
  {
    code: "64",
    level: "chapter",
    description: "Footwear, gaiters and the like; parts of such articles",
  },
  { code: "69", level: "chapter", description: "Ceramic products" },
  { code: "73", level: "chapter", description: "Articles of iron or steel" },
  {
    code: "87",
    level: "chapter",
    description: "Vehicles other than railway or tramway rolling stock",
  },
  {
    code: "94",
    level: "chapter",
    description: "Furniture; bedding, mattresses, lamps and lighting fittings",
  },
  {
    code: "0306",
    level: "heading",
    description: "Crustaceans, whether in shell or not, live, fresh, chilled, frozen",
    parent: "03",
  },
  { code: "1006", level: "heading", description: "Rice", parent: "10" },
  {
    code: "4202",
    level: "heading",
    description: "Trunks, suit-cases, handbags, wallets and similar containers",
    parent: "42",
  },
  {
    code: "4602",
    level: "heading",
    description: "Basketwork, wickerwork and other articles of plaiting materials",
    parent: "46",
  },
  {
    code: "4819",
    level: "heading",
    description: "Cartons, boxes, cases, bags and other packing containers of paper",
    parent: "48",
  },
  {
    code: "5310",
    level: "heading",
    description: "Woven fabrics of jute or of other textile bast fibres",
    parent: "53",
  },
  {
    code: "6109",
    level: "heading",
    description: "T-shirts, singlets and other vests, knitted or crocheted",
    parent: "61",
  },
  {
    code: "6110",
    level: "heading",
    description: "Jerseys, pullovers, cardigans, waistcoats and similar articles, knitted",
    parent: "61",
  },
  {
    code: "6203",
    level: "heading",
    description: "Men's or boys' suits, jackets, trousers and shorts, not knitted",
    parent: "62",
  },
  {
    code: "6302",
    level: "heading",
    description: "Bed linen, table linen, toilet linen and kitchen linen",
    parent: "63",
  },
  {
    code: "6305",
    level: "heading",
    description: "Sacks and bags, of a kind used for the packing of goods",
    parent: "63",
  },
  {
    code: "6403",
    level: "heading",
    description: "Footwear with outer soles of rubber, plastics, leather; uppers of leather",
    parent: "64",
  },
  {
    code: "6911",
    level: "heading",
    description: "Tableware, kitchenware of porcelain or china",
    parent: "69",
  },
  {
    code: "7318",
    level: "heading",
    description: "Screws, bolts, nuts, washers and similar articles of iron or steel",
    parent: "73",
  },
  {
    code: "8714",
    level: "heading",
    description: "Parts and accessories of bicycles and other cycles",
    parent: "87",
  },
  {
    code: "9403",
    level: "heading",
    description: "Other furniture and parts thereof",
    parent: "94",
  },
];

// category slug -> [HS code, primary]
export const CATEGORY_HS: Record<string, string[]> = {
  knitwear: ["6109", "6110"],
  denim: ["6203"],
  fabrics: ["52"],
  "bed-linen": ["6302"],
  towels: ["6302"],
  "cushion-covers": ["6302"],
  "jute-bags": ["6305", "4202"],
  "hessian-fabric": ["5310"],
  "jute-yarn": ["53"],
  "wallets-belts": ["4202"],
  "leather-bags": ["4202"],
  "leather-shoes": ["6403"],
  "casual-shoes": ["6403"],
  "baskets-storage": ["4602"],
  "kantha-throws": ["63"],
  "rugs-mats": ["57"],
  "rice-grains": ["1006"],
  spices: ["09"],
  "bicycle-parts": ["8714"],
  fasteners: ["7318"],
  castings: ["73"],
  tableware: ["6911"],
  "dinner-sets": ["6911"],
  "corrugated-cartons": ["4819"],
  "paper-bags": ["4819"],
  "wooden-furniture": ["9403"],
  "frozen-shrimp": ["0306"],
  crab: ["0306"],
};
