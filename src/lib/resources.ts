/** One definition drives admin forms, tables and server-side validation. */
export type Field = {
  name: string; label: string;
  type: "text" | "textarea" | "int" | "float" | "money" | "bool" | "select" | "date" | "list" | "ref" | "image" | "days" | "stages";
  options?: string[]; ref?: string; required?: boolean; hide?: boolean;
};
export type Resource = { model: string; title: string; perm: string; label: string; order: object; fields: Field[] };
const f = (name: string, label: string, type: Field["type"] = "text", extra: Partial<Field> = {}): Field => ({ name, label, type, ...extra });
const req = { required: true };
const kind = f("kind", "Type", "select", { options: ["LAUNDRY", "CARWASH"], required: true });
const active = f("active", "Active", "bool");

export const RESOURCES: Record<string, Resource> = {
  categories: { model: "serviceCategory", title: "Service categories", perm: "services.manage", label: "name", order: { sort: "asc" }, fields: [f("name", "Name", "text", req), kind, f("sort", "Sort order", "int")] },
  services: { model: "service", title: "Services", perm: "services.manage", label: "name", order: { name: "asc" }, fields: [
    f("name", "Name", "text", req), kind, f("categoryId", "Category", "ref", { ref: "categories", required: true }), f("slug", "URL slug", "text", { required: true, hide: true }),
    f("description", "Description", "textarea", { required: true, hide: true }), f("imageUrl", "Image", "image", { hide: true }),
    f("pricingMethod", "Pricing method", "select", { options: ["ITEM", "KG", "PACKAGE", "QUOTE", "VEHICLE"], required: true }),
    f("processingHours", "Processing (hours)", "int"), f("durationMinutes", "Wash duration (min)", "int"), f("options", "Options (comma separated)", "list", { hide: true }),
    f("instructions", "Special instructions", "textarea", { hide: true }), f("workflow", "Processing stages (laundry)", "stages", { hide: true }), active] },
  prices: { model: "servicePrice", title: "Prices", perm: "services.manage", label: "label", order: { serviceId: "asc" }, fields: [
    f("serviceId", "Service", "ref", { ref: "services", required: true }), f("label", "Item / package", "text", req), f("unit", "Unit", "select", { options: ["item", "kg", "package", "vehicle"], required: true }),
    f("priceCents", "Price", "money", req), f("vehicleCategoryId", "Vehicle category (car wash)", "ref", { ref: "vehicle-categories" }), f("branchId", "Branch only", "ref", { ref: "branches" }), active] },
  addons: { model: "serviceAddon", title: "Add-ons", perm: "services.manage", label: "name", order: { name: "asc" }, fields: [
    f("name", "Name", "text", req), kind, f("serviceId", "Only for service", "ref", { ref: "services" }), f("priceCents", "Price", "money", req), f("minutes", "Extra minutes", "int"), active] },
  "vehicle-categories": { model: "vehicleCategory", title: "Vehicle categories", perm: "services.manage", label: "name", order: { sort: "asc" }, fields: [f("name", "Name", "text", req), f("sort", "Sort order", "int"), active] },
  packages: { model: "package", title: "Subscription packages", perm: "promotions.manage", label: "name", order: { name: "asc" }, fields: [
    f("name", "Name", "text", req), f("description", "Description", "textarea"), f("serviceId", "Car wash service", "ref", { ref: "services", required: true }), f("credits", "Washes included", "int", req), f("validDays", "Valid (days)", "int", req), f("priceCents", "Price", "money", req), active] },
  promotions: { model: "promotion", title: "Promotions", perm: "promotions.manage", label: "code", order: { code: "asc" }, fields: [
    f("code", "Code", "text", req), f("name", "Name", "text", req), f("description", "Description", "textarea", { hide: true }), f("type", "Type", "select", { options: ["PERCENT", "FIXED"], required: true }),
    f("value", "Value (percent, or cents if fixed)", "int", req), f("appliesTo", "Applies to", "select", { options: ["ALL", "LAUNDRY", "CARWASH"], required: true }), f("serviceId", "Only for service", "ref", { ref: "services", hide: true }),
    f("minOrderCents", "Minimum spend", "money", { hide: true }), f("startsAt", "Starts", "date"), f("endsAt", "Ends", "date"), f("usageLimit", "Total usage limit", "int", { hide: true }), f("perUserLimit", "Uses per customer", "int", { hide: true }),
    f("firstOrderOnly", "First order only", "bool", { hide: true }), f("showOnSite", "Show on website", "bool"), active] },
  branches: { model: "branch", title: "Branches", perm: "branches.manage", label: "name", order: { name: "asc" }, fields: [
    f("name", "Name", "text", req), f("address", "Address", "text", req), f("phone", "Phone", "text", req), f("email", "Email"), f("openTime", "Opens (HH:MM)", "text", req), f("closeTime", "Closes (HH:MM)", "text", req),
    f("openDays", "Open days", "days"), f("lat", "Latitude", "float", { hide: true }), f("lng", "Longitude", "float", { hide: true }), active] },
  bays: { model: "washBay", title: "Car wash bays", perm: "branches.manage", label: "name", order: { name: "asc" }, fields: [f("branchId", "Branch", "ref", { ref: "branches", required: true }), f("name", "Bay name", "text", req), active] },
  "branch-services": { model: "branchService", title: "Branch service availability", perm: "branches.manage", label: "serviceId", order: { branchId: "asc" }, fields: [f("branchId", "Branch", "ref", { ref: "branches", required: true }), f("serviceId", "Service", "ref", { ref: "services", required: true }), f("available", "Available", "bool")] },
  equipment: { model: "equipment", title: "Equipment", perm: "inventory.manage", label: "name", order: { name: "asc" }, fields: [
    f("branchId", "Branch", "ref", { ref: "branches", required: true }), f("name", "Name", "text", req), f("type", "Type", "text", req), f("status", "Status", "select", { options: ["OPERATIONAL", "NEEDS_SERVICE", "OUT_OF_ORDER"], required: true }), f("nextServiceAt", "Next service", "date")] },
  utilities: { model: "utilityReading", title: "Water & electricity use", perm: "inventory.manage", label: "type", order: { date: "desc" }, fields: [
    f("branchId", "Branch", "ref", { ref: "branches", required: true }), f("type", "Utility", "select", { options: ["WATER", "ELECTRICITY"], required: true }), f("date", "Date", "date", req), f("units", "Units (m³ / kWh)", "float", req), f("costCents", "Cost", "money")] },
  suppliers: { model: "supplier", title: "Suppliers", perm: "inventory.manage", label: "name", order: { name: "asc" }, fields: [f("name", "Name", "text", req), f("phone", "Phone"), f("email", "Email"), f("address", "Address")] },
  expenses: { model: "expense", title: "Expenses", perm: "finance.manage", label: "description", order: { date: "desc" }, fields: [
    f("date", "Date", "date", req), f("category", "Category", "select", { options: ["Rent", "Electricity", "Water", "Internet", "Salaries", "Cleaning supplies", "Fuel", "Vehicle maintenance", "Equipment maintenance", "Marketing", "Supplier payment", "Delivery", "Other"], required: true }),
    f("description", "Description", "text", req), f("amountCents", "Amount", "money", req), f("branchId", "Branch", "ref", { ref: "branches", required: true }), f("supplierId", "Supplier", "ref", { ref: "suppliers", hide: true }), f("directCost", "Direct cost of service", "bool")] },
  corporate: { model: "corporateAccount", title: "Corporate accounts", perm: "corporate.manage", label: "name", order: { name: "asc" }, fields: [
    f("name", "Company", "text", req), f("industry", "Industry", "select", { options: ["Hotel", "Restaurant", "Hospital", "Salon", "Office", "Property manager", "Car rental", "Corporate fleet", "Other"] }), f("contactName", "Contact person"), f("email", "Email"), f("phone", "Phone"), f("creditLimitCents", "Credit limit", "money"), f("paymentTermDays", "Payment terms (days)", "int"), active] },
  "corporate-prices": { model: "corporatePrice", title: "Contract prices", perm: "corporate.manage", label: "priceId", order: { accountId: "asc" }, fields: [f("accountId", "Company", "ref", { ref: "corporate", required: true }), f("priceId", "Price list item", "ref", { ref: "prices", required: true }), f("priceCents", "Agreed price", "money", req)] },
  fleet: { model: "vehicle", title: "Company vehicles", perm: "delivery.manage", label: "plate", order: { plate: "asc" }, fields: [f("plate", "Plate", "text", req), f("description", "Description", "text", req), f("status", "Status", "select", { options: ["ACTIVE", "MAINTENANCE", "RETIRED"], required: true }), f("branchId", "Branch", "ref", { ref: "branches" }), f("nextServiceAt", "Next service", "date")] },
  faqs: { model: "faq", title: "FAQs", perm: "content.manage", label: "question", order: { sort: "asc" }, fields: [f("question", "Question", "text", req), f("answer", "Answer", "textarea", req), f("sort", "Sort order", "int")] },
  team: { model: "teamMember", title: "Team members", perm: "content.manage", label: "name", order: { sort: "asc" }, fields: [f("name", "Name", "text", req), f("title", "Job title", "text", req), f("photoUrl", "Photo", "image"), f("sort", "Sort order", "int")] },
};
