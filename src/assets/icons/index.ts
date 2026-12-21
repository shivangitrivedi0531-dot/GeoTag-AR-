import type { ARIconDefinition } from '../../core/types';

export { ENGINEERING_CATEGORIES, ENGINEERING_ICONS } from './catalog';

/**
 * Legacy 3-icon smoke-test set kept for lightweight harness checks.
 */
export const DEFAULT_TEST_ICONS: readonly ARIconDefinition[] = [
  {
    id: 'test/general/pin-red',
    name: 'Pin',
    label: 'Pin',
    categoryId: 'test',
    categoryName: 'Test Assets',
    subcategoryId: 'general',
    subcategoryName: 'General',
    source: require('./pin-red.png'),
    defaultScale: [0.25, 0.25, 0.25],
  },
  {
    id: 'test/general/flag-blue',
    name: 'Flag',
    label: 'Flag',
    categoryId: 'test',
    categoryName: 'Test Assets',
    subcategoryId: 'general',
    subcategoryName: 'General',
    source: require('./flag-blue.png'),
    defaultScale: [0.25, 0.25, 0.25],
  },
  {
    id: 'test/general/marker-amber',
    name: 'Marker',
    label: 'Marker',
    categoryId: 'test',
    categoryName: 'Test Assets',
    subcategoryId: 'general',
    subcategoryName: 'General',
    source: require('./marker-amber.png'),
    defaultScale: [0.25, 0.25, 0.25],
  },
];
