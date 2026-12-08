// Server-side service catalog derived from the same JSON the site renders.
import data from '../../src/data/services.json' with { type: 'json' };

export interface CatalogCategory {
  slug: string;
  name: string;
  items: Array<{ name: string; price: number }>;
}

export function listCategories(): CatalogCategory[] {
  return data.categories.map((c) => ({
    slug: c.slug,
    name: c.name,
    items: c.services.map((s) => ({ name: s.name, price: s.price })),
  }));
}

export function findItem(slug: string, itemName: string): { price: number; categoryName: string } | null {
  const category = data.categories.find((c) => c.slug === slug);
  if (!category) return null;
  const item = category.services.find((s) => s.name === itemName);
  if (!item) return null;
  return { price: item.price, categoryName: category.name };
}

export function hasCategory(slug: string): boolean {
  return data.categories.some((c) => c.slug === slug);
}
