import { GeoTagARError } from './errors';
import type {
  ARCategoryDefinition,
  ARIconDefinition,
  ARSubcategoryDefinition,
} from './types';

export class IconRegistry {
  private readonly icons = new Map<string, ARIconDefinition>();
  private readonly categories = new Map<string, { id: string; name: string; subcategories: Map<string, ARSubcategoryDefinition> }>();
  private selectedId: string | null = null;

  constructor(
    initialIcons: readonly ARIconDefinition[] = [],
    initialSelectedId?: string,
    initialCategories: readonly ARCategoryDefinition[] = [],
  ) {
    for (const cat of initialCategories) {
      this.ensureCategory(cat.id, cat.name);
      for (const sub of cat.subcategories) {
        this.ensureSubcategory(cat.id, cat.name, sub.id, sub.name);
      }
    }
    for (const icon of initialIcons) {
      this.register(icon);
    }
    if (initialSelectedId !== undefined) {
      this.select(initialSelectedId);
    } else if (initialIcons.length > 0 && initialIcons[0]) {
      this.selectedId = initialIcons[0].id;
    }
  }

  register(icon: ARIconDefinition): void {
    const id = icon.id.trim();
    const displayName = (icon.name || icon.label || '').trim();
    const categoryId = icon.categoryId.trim();
    const categoryName = icon.categoryName.trim();
    const subcategoryId = icon.subcategoryId.trim();
    const subcategoryName = icon.subcategoryName.trim();

    if (!id) {
      throw new GeoTagARError('INVALID_ICON', 'Icon id must be a non-empty string.', {
        recoverable: true,
      });
    }
    if (!displayName) {
      throw new GeoTagARError('INVALID_ICON', `Icon '${id}' must have a non-empty name.`, {
        recoverable: true,
      });
    }
    if (!categoryId || !categoryName || !subcategoryId || !subcategoryName) {
      throw new GeoTagARError(
        'INVALID_ICON',
        `Icon '${id}' must specify non-empty categoryId, categoryName, subcategoryId, and subcategoryName.`,
        { recoverable: true, details: { iconId: id } },
      );
    }
    if (this.icons.has(id)) {
      throw new GeoTagARError('INVALID_ICON', `Icon '${id}' is already registered.`, {
        recoverable: true,
        details: { iconId: id },
      });
    }

    this.ensureSubcategory(categoryId, categoryName, subcategoryId, subcategoryName);

    this.icons.set(id, {
      ...icon,
      id,
      name: displayName,
      label: displayName,
      categoryId,
      categoryName,
      subcategoryId,
      subcategoryName,
      defaultScale: icon.defaultScale ?? [0.3, 0.3, 0.3],
    });
  }

  list(): readonly ARIconDefinition[] {
    return Array.from(this.icons.values());
  }

  getCategories(): readonly ARCategoryDefinition[] {
    return Array.from(this.categories.values()).map((cat) => ({
      id: cat.id,
      name: cat.name,
      subcategories: Array.from(cat.subcategories.values()),
    }));
  }

  getCategory(categoryId: string): ARCategoryDefinition | undefined {
    const cat = this.categories.get(categoryId);
    if (!cat) return undefined;
    return {
      id: cat.id,
      name: cat.name,
      subcategories: Array.from(cat.subcategories.values()),
    };
  }

  getSubcategories(categoryId: string): readonly ARSubcategoryDefinition[] {
    const cat = this.categories.get(categoryId);
    return cat ? Array.from(cat.subcategories.values()) : [];
  }

  getIconsByCategory(categoryId: string): readonly ARIconDefinition[] {
    const result: ARIconDefinition[] = [];
    for (const icon of this.icons.values()) {
      if (icon.categoryId === categoryId) result.push(icon);
    }
    return result;
  }

  getIconsBySubcategory(categoryId: string, subcategoryId: string): readonly ARIconDefinition[] {
    const result: ARIconDefinition[] = [];
    for (const icon of this.icons.values()) {
      if (icon.categoryId === categoryId && icon.subcategoryId === subcategoryId) {
        result.push(icon);
      }
    }
    return result;
  }

  get(iconId: string): ARIconDefinition | undefined {
    return this.icons.get(iconId);
  }

  require(iconId: string): ARIconDefinition {
    const icon = this.icons.get(iconId);
    if (!icon) {
      throw new GeoTagARError('ICON_NOT_FOUND', `Icon '${iconId}' is not registered.`, {
        recoverable: true,
        details: { iconId },
      });
    }
    return icon;
  }

  select(iconId: string): ARIconDefinition {
    const icon = this.require(iconId);
    this.selectedId = icon.id;
    return icon;
  }

  clearSelection(): void {
    this.selectedId = null;
  }

  getSelectedId(): string | null {
    return this.selectedId;
  }

  getSelected(): ARIconDefinition | null {
    return this.selectedId ? (this.icons.get(this.selectedId) ?? null) : null;
  }

  private ensureCategory(categoryId: string, categoryName: string) {
    let cat = this.categories.get(categoryId);
    if (!cat) {
      cat = { id: categoryId, name: categoryName, subcategories: new Map() };
      this.categories.set(categoryId, cat);
    }
    return cat;
  }

  private ensureSubcategory(
    categoryId: string,
    categoryName: string,
    subcategoryId: string,
    subcategoryName: string,
  ): void {
    const cat = this.ensureCategory(categoryId, categoryName);
    if (!cat.subcategories.has(subcategoryId)) {
      cat.subcategories.set(subcategoryId, { id: subcategoryId, name: subcategoryName });
    }
  }
}
