import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { GeoTagARError } from '../src/core/errors';
import { IconRegistry } from '../src/core/iconRegistry';
import type { ARIconDefinition } from '../src/core/types';

const ICONS: ARIconDefinition[] = [
  {
    id: 'energy-infrastructure/core-energy-assets/transformer',
    name: 'Transformer',
    label: 'Transformer',
    categoryId: 'energy-infrastructure',
    categoryName: 'Energy Infrastructure Asset Icons',
    subcategoryId: 'core-energy-assets',
    subcategoryName: 'Energy Infrastructure Asset Icons',
    source: { uri: 'asset://transformer.png' },
  },
  {
    id: 'energy-infrastructure/recommended-additional-assets/rmu',
    name: 'RMU',
    subtitle: '(Ring Main Unit)',
    label: 'RMU',
    categoryId: 'energy-infrastructure',
    categoryName: 'Energy Infrastructure Asset Icons',
    subcategoryId: 'recommended-additional-assets',
    subcategoryName: 'Recommended Additional Assets',
    source: { uri: 'asset://rmu.png' },
    defaultScale: [0.35, 0.35, 0.35],
  },
  {
    id: 'water-infrastructure/canal-infrastructure/main-canal',
    name: 'Main Canal',
    subtitle: '(Primary Canal)',
    label: 'Main Canal',
    categoryId: 'water-infrastructure',
    categoryName: 'Water Infrastructure Asset Icons – Canals, Rivers & Dams',
    subcategoryId: 'canal-infrastructure',
    subcategoryName: 'Canal Infrastructure',
    source: { uri: 'asset://main-canal.png' },
  },
];

describe('IconRegistry', () => {
  it('registers icons with category/subcategory indexing and preserves names separately', () => {
    const registry = new IconRegistry(ICONS);
    assert.equal(registry.list().length, 3);
    assert.equal(registry.getCategories().length, 2);
    assert.equal(registry.getSubcategories('energy-infrastructure').length, 2);
    assert.equal(registry.getIconsByCategory('energy-infrastructure').length, 2);
    assert.equal(
      registry.getIconsBySubcategory('energy-infrastructure', 'recommended-additional-assets').length,
      1,
    );
    assert.equal(registry.getSelected()?.name, 'Transformer');
    assert.deepEqual(registry.getSelected()?.defaultScale, [0.3, 0.3, 0.3]);
  });

  it('selects another icon and preserves explicit scale and subtitle', () => {
    const registry = new IconRegistry(ICONS, 'energy-infrastructure/recommended-additional-assets/rmu');
    assert.equal(registry.getSelected()?.name, 'RMU');
    assert.equal(registry.getSelected()?.subtitle, '(Ring Main Unit)');
    assert.deepEqual(registry.getSelected()?.defaultScale, [0.35, 0.35, 0.35]);
    registry.select('water-infrastructure/canal-infrastructure/main-canal');
    assert.equal(registry.getSelected()?.name, 'Main Canal');
  });

  it('returns empty arrays for unknown categories/subcategories', () => {
    const registry = new IconRegistry(ICONS);
    assert.deepEqual(registry.getSubcategories('unknown'), []);
    assert.deepEqual(registry.getIconsByCategory('unknown'), []);
    assert.deepEqual(registry.getIconsBySubcategory('energy-infrastructure', 'unknown'), []);
  });

  it('throws ICON_NOT_FOUND for unknown icon selection', () => {
    const registry = new IconRegistry(ICONS);
    assert.throws(
      () => registry.select('missing'),
      (err: unknown) => err instanceof GeoTagARError && err.code === 'ICON_NOT_FOUND',
    );
  });

  it('rejects duplicate, empty, or unclassified icon definitions', () => {
    const registry = new IconRegistry(ICONS);
    assert.throws(
      () => registry.register(ICONS[0]!),
      (err: unknown) => err instanceof GeoTagARError && err.code === 'INVALID_ICON',
    );
    assert.throws(
      () =>
        registry.register({
          id: '  ',
          name: 'Empty',
          label: 'Empty',
          categoryId: 'a',
          categoryName: 'A',
          subcategoryId: 'b',
          subcategoryName: 'B',
          source: { uri: 'asset://x.png' },
        }),
      (err: unknown) => err instanceof GeoTagARError && err.code === 'INVALID_ICON',
    );
    assert.throws(
      () =>
        registry.register({
          id: 'bad-cat',
          name: 'NoCat',
          label: 'NoCat',
          categoryId: '',
          categoryName: '',
          subcategoryId: 'b',
          subcategoryName: 'B',
          source: { uri: 'asset://x.png' },
        }),
      (err: unknown) => err instanceof GeoTagARError && err.code === 'INVALID_ICON',
    );
  });
});
