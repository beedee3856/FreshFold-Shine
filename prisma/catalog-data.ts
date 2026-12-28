export const buildSlug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
export const VEHICLES = ["Saloon", "Hatchback", "SUV", "4x4", "Pickup", "Van", "Minibus", "Motorcycle", "Commercial vehicle"];

const WASH = ["WASHING", "DRYING", "FOLDING", "QUALITY_CHECK"];
const PRESS = ["WASHING", "DRYING", "IRONING", "FOLDING", "QUALITY_CHECK"];
const DRY = ["PROCESSING", "IRONING", "FOLDING", "QUALITY_CHECK"];
type L = { name: string; description: string; method: string; hours: number; workflow: string[]; prices: [string, string, number][]; options?: string[]; instructions?: string };

export const LAUNDRY: Record<string, L[]> = {
  "Everyday laundry": [
    { name: "Regular washing", description: "Sorted, washed, dried and folded everyday clothing.", method: "KG", hours: 24, workflow: WASH, options: ["Warm wash", "Cold wash"], prices: [["Mixed wash", "kg", 150]] },
    { name: "Washing and ironing", description: "Full wash with a crisp press, returned ready to wear.", method: "KG", hours: 48, workflow: PRESS, options: ["Hangers", "Folded"], prices: [["Wash and iron", "kg", 250], ["Shirt", "item", 100], ["Trousers", "item", 120]] },
    { name: "Ironing only", description: "Professional pressing for clean garments.", method: "ITEM", hours: 24, workflow: ["IRONING", "FOLDING", "QUALITY_CHECK"], prices: [["Shirt", "item", 60], ["Trousers", "item", 70], ["Dress", "item", 100]] },
  ],
  "Dry cleaning and garment care": [
    { name: "Dry cleaning", description: "Solvent cleaning for garments that should not be water washed.", method: "ITEM", hours: 72, workflow: DRY, prices: [["Jacket", "item", 350], ["Dress", "item", 450], ["Coat", "item", 600]] },
    { name: "Suit cleaning", description: "Two or three piece suits cleaned, shaped and pressed.", method: "ITEM", hours: 72, workflow: DRY, prices: [["2-piece suit", "item", 600], ["3-piece suit", "item", 750]] },
    { name: "Delicate garment cleaning", description: "Gentle handling for silk, lace, beadwork and wool.", method: "ITEM", hours: 72, workflow: DRY, instructions: "Tell us about loose trims or known weak seams.", prices: [["Delicate item", "item", 500]] },
  ],
  "Home textiles": [
    { name: "Bedding and duvet cleaning", description: "Deep clean for duvets, sheets and pillows.", method: "ITEM", hours: 48, workflow: WASH, prices: [["Duvet", "item", 600], ["Bedsheet set", "item", 300], ["Pillow", "item", 150]] },
    { name: "Blanket washing", description: "Large-drum washing that keeps blankets soft.", method: "ITEM", hours: 48, workflow: WASH, prices: [["Single blanket", "item", 400], ["Double blanket", "item", 550]] },
    { name: "Curtains cleaning", description: "Dust and odour removal, pressed on request.", method: "KG", hours: 72, workflow: PRESS, prices: [["Curtains", "kg", 300]] },
    { name: "Carpet cleaning", description: "Shampooed, extracted and fully dried carpets and rugs.", method: "ITEM", hours: 96, workflow: ["WASHING", "DRYING", "QUALITY_CHECK"], prices: [["Small rug", "item", 800], ["Medium carpet", "item", 1500], ["Large carpet", "item", 2500]] },
  ],
  "Bulk, express and commercial": [
    { name: "Bulk laundry", description: "Better value for large household loads.", method: "PACKAGE", hours: 48, workflow: WASH, prices: [["20 kg bundle", "package", 2400], ["50 kg bundle", "package", 5500]] },
    { name: "Commercial laundry", description: "Linen and uniforms for hotels, restaurants, clinics and salons.", method: "KG", hours: 48, workflow: PRESS, prices: [["Commercial linen", "kg", 120]] },
    { name: "Express laundry", description: "Priority wash, dry and fold, ready the same day.", method: "KG", hours: 8, workflow: WASH, prices: [["Express wash", "kg", 300]] },
    { name: "Pickup and delivery laundry", description: "A ready-made bag collected from your door and returned.", method: "PACKAGE", hours: 48, workflow: WASH, prices: [["Laundry bag (up to 8 kg)", "package", 1300]] },
  ],
};

type C = { name: string; category: string; description: string; price: number; minutes: number; only?: string[]; quote?: boolean };
const BIG = ["SUV", "4x4"];
export const CARWASH: C[] = [
  { name: "Basic exterior wash", category: "Washing", description: "Foam wash, rinse and towel dry.", price: 300, minutes: 30 },
  { name: "Interior cleaning", category: "Washing", description: "Vacuum, dashboard wipe and windows.", price: 400, minutes: 45 },
  { name: "Full car wash", category: "Washing", description: "Exterior wash plus interior cleaning.", price: 600, minutes: 60 },
  { name: "Premium wash", category: "Washing", description: "Full wash with wax spray and tyre dressing.", price: 1200, minutes: 90 },
  { name: "Engine cleaning", category: "Specialist and fleet", description: "Careful degrease and low-pressure rinse.", price: 800, minutes: 45 },
  { name: "Interior detailing", category: "Detailing", description: "Deep clean of every interior surface.", price: 3000, minutes: 180 },
  { name: "Exterior detailing", category: "Detailing", description: "Decontamination, polish and protection.", price: 3500, minutes: 180 },
  { name: "Upholstery cleaning", category: "Detailing", description: "Shampoo and extraction for seats and trim.", price: 2000, minutes: 120 },
  { name: "Carpet cleaning", category: "Detailing", description: "Vehicle carpets and mats shampooed.", price: 1200, minutes: 60 },
  { name: "Waxing and polishing", category: "Detailing", description: "Machine polish and wax for deep shine.", price: 2500, minutes: 120 },
  { name: "Tyre and rim cleaning", category: "Washing", description: "Brake dust removal and tyre dressing.", price: 300, minutes: 30 },
  { name: "SUV and 4x4 cleaning", category: "Washing", description: "Extra underbody and arch cleaning for larger vehicles.", price: 800, minutes: 75, only: BIG },
  { name: "Motorcycle washing", category: "Washing", description: "Foam wash, chain-safe rinse and dry.", price: 400, minutes: 20, only: ["Motorcycle"] },
  { name: "Fleet washing", category: "Specialist and fleet", description: "Scheduled washing for company fleets. Request a quotation.", price: 0, minutes: 60, quote: true },
  { name: "Subscription car wash", category: "Specialist and fleet", description: "Prepaid wash bundles — see packages on the pricing page.", price: 600, minutes: 60 },
];
