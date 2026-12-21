import React, { useEffect, useMemo, useState } from 'react';
import {
  Image,
  Platform as RNPlatform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import {
  GeoTagARSession,
  type ARSessionSnapshot,
  type CaptureResult,
} from '../src';
import { GeoTagARView, createNativeCaptureDefaults } from '../src/adapters/native';
import { ENGINEERING_CATEGORIES, ENGINEERING_ICONS } from '../src/assets/icons';

const ALL_SUBCATEGORIES = '__all__';
const RETICLE_Y = 0.38;

/**
 * Minimal validation harness implementing focus-first AR asset placement:
 * live camera + focus reticle (neutral/green/unavailable) + Apply Asset only on
 * fresh reliable hit-test + reposition via focus + stamped image preview & metadata.
 * Not a production application UI.
 */
export function GeoTagARHarness(): React.JSX.Element {
  const { adapter, session } = useMemo(() => {
    const platform = RNPlatform.OS === 'ios' ? 'ios' : 'android';
    const defaults = createNativeCaptureDefaults({ platform });
    const arSession = new GeoTagARSession(defaults.adapter, {
      categories: ENGINEERING_CATEGORIES,
      icons: ENGINEERING_ICONS,
      initialIconId: ENGINEERING_ICONS[0]?.id,
      locationProvider: defaults.locationProvider,
      stampCompositor: defaults.stampCompositor,
      requireLocation: true,
      requireStamp: true,
    });
    return { adapter: defaults.adapter, session: arSession };
  }, []);

  const categories = useMemo(() => session.getCategories(), [session]);
  const [selectedCategoryId, setSelectedCategoryId] = useState<string>(categories[0]?.id ?? '');
  const subcategories = useMemo(
    () => (selectedCategoryId ? session.getSubcategories(selectedCategoryId) : []),
    [session, selectedCategoryId],
  );
  const [selectedSubcategoryId, setSelectedSubcategoryId] = useState<string>(ALL_SUBCATEGORIES);
  const [assetsOpen, setAssetsOpen] = useState<boolean>(false);
  const [movingAnchorId, setMovingAnchorId] = useState<string | null>(null);

  const handleSelectCategory = (categoryId: string) => {
    setSelectedCategoryId(categoryId);
    setSelectedSubcategoryId(ALL_SUBCATEGORIES);
  };

  const visibleIcons = useMemo(() => {
    if (!selectedCategoryId) return [];
    return selectedSubcategoryId === ALL_SUBCATEGORIES
      ? session.getIconsByCategory(selectedCategoryId)
      : session.getIconsBySubcategory(selectedCategoryId, selectedSubcategoryId);
  }, [session, selectedCategoryId, selectedSubcategoryId]);

  const [snapshot, setSnapshot] = useState<ARSessionSnapshot>(() => session.getSnapshot());
  const [lastCapture, setLastCapture] = useState<CaptureResult | null>(null);
  const [statusMessage, setStatusMessage] = useState<string>('Focus reticle on a surface');

  useEffect(() => {
    const unsubscribe = session.subscribe({
      onStateChange: (next) => setSnapshot(next),
      onError: (err) => setStatusMessage(`${err.code}: ${err.message}`),
    });

    let focusInterval: ReturnType<typeof setInterval> | null = null;
    session
      .start()
      .then(() => {
        setStatusMessage('AR active — move gently until reticle turns green');
        focusInterval = setInterval(() => {
          if (session.getSnapshot().active) {
            void session
              .updateFocusAtScreenPoint({ x: 0.5, y: RETICLE_Y, space: 'normalized' })
              .catch(() => {
                // Surfaced via onError listener
              });
          }
        }, 200);
      })
      .catch(() => {
        // Error captured in session listener
      });

    return () => {
      if (focusInterval) clearInterval(focusInterval);
      unsubscribe();
      void session.stop();
    };
  }, [session]);

  const activeAnchor = snapshot.anchors[snapshot.anchors.length - 1] ?? null;
  const canApply = snapshot.active && Boolean(snapshot.selectedIconId) && snapshot.focusState === 'ready';

  const handleApply = async () => {
    try {
      if (movingAnchorId) {
        const moved = await session.repositionAnchorToFocus(movingAnchorId);
        setMovingAnchorId(null);
        setStatusMessage(`Moved ${moved.iconName}`);
      } else {
        const placed = await session.applyFocusedAsset();
        setStatusMessage(
          `Anchored ${placed.iconName} [${placed.categoryName} / ${placed.subcategoryName}]`,
        );
      }
    } catch {
      // Reflected in statusMessage via onError
    }
  };

  const handleToggleMove = () => {
    if (movingAnchorId) {
      setMovingAnchorId(null);
      setStatusMessage('Reposition cancelled');
    } else if (activeAnchor) {
      setMovingAnchorId(activeAnchor.anchorId);
      setStatusMessage(`Focus reticle on new spot for ${activeAnchor.iconName}, then tap Apply Move.`);
    }
  };

  const handleRemove = async () => {
    if (!activeAnchor) return;
    try {
      await session.removeAnchor(activeAnchor.anchorId);
      if (movingAnchorId === activeAnchor.anchorId) setMovingAnchorId(null);
      setStatusMessage(`Removed ${activeAnchor.iconName}`);
    } catch {
      // Reflected in statusMessage via onError
    }
  };

  const handleCapture = async () => {
    try {
      const result = await session.capturePhoto({ saveToCameraRoll: false });
      setLastCapture(result);
      setStatusMessage(`Stamped (${result.processingStatus}) -> ${result.fileName}`);
    } catch {
      // Reflected in statusMessage via onError
    }
  };

  const reticleStyle =
    snapshot.focusState === 'ready'
      ? styles.reticleReady
      : snapshot.focusState === 'searching'
        ? styles.reticleSearching
        : styles.reticleUnavailable;

  const reticleText =
    snapshot.focusState === 'ready'
      ? movingAnchorId
        ? 'Ready — tap Apply Move'
        : 'Ready — tap Apply Asset'
      : snapshot.focusState === 'searching'
        ? 'Scanning surface…'
        : 'Move phone gently to track';

  return (
    <View style={styles.root}>
      {/* Reticle and controls sit strictly outside ViroARScene so captures exclude them */}
      <GeoTagARView session={session} adapter={adapter} style={styles.arView} />

      <View pointerEvents="none" style={styles.reticleOverlay}>
        <View style={[styles.reticle, reticleStyle]}>
          <View
            style={[
              styles.reticleDot,
              snapshot.focusState === 'ready'
                ? styles.dotReady
                : snapshot.focusState === 'searching'
                  ? styles.dotSearching
                  : styles.dotUnavailable,
            ]}
          />
        </View>
        <Text style={styles.reticleBadge}>{reticleText}</Text>
      </View>

      <View style={styles.hud}>
        <Text style={styles.text}>
          Tracking: {snapshot.tracking.state} ({snapshot.tracking.reason}) | Focus:{' '}
          {snapshot.focusState} | Anchors: {snapshot.anchors.length}
        </Text>
        <Text style={styles.text} numberOfLines={2}>
          {statusMessage}
        </Text>

        {/* Action controls */}
        <View style={styles.row}>
          <Pressable
            onPress={() => void handleApply()}
            disabled={!canApply}
            style={[styles.applyButton, !canApply && styles.buttonDisabled]}
          >
            <Text style={styles.buttonText}>{movingAnchorId ? 'Apply Move' : 'Apply Asset'}</Text>
          </Pressable>
          <Pressable
            onPress={handleToggleMove}
            disabled={!activeAnchor}
            style={[styles.button, !activeAnchor && styles.buttonDisabled]}
          >
            <Text style={styles.buttonText}>{movingAnchorId ? 'Cancel Move' : 'Move'}</Text>
          </Pressable>
          <Pressable
            onPress={() => void handleRemove()}
            disabled={!activeAnchor}
            style={[styles.button, !activeAnchor && styles.buttonDisabled]}
          >
            <Text style={styles.buttonText}>Remove</Text>
          </Pressable>
          <Pressable onPress={() => void handleCapture()} style={styles.button}>
            <Text style={styles.buttonText}>Capture</Text>
          </Pressable>
          <Pressable onPress={() => setAssetsOpen((v) => !v)} style={styles.button}>
            <Text style={styles.buttonText}>{assetsOpen ? 'Hide Icons' : 'Icons'}</Text>
          </Pressable>
        </View>

        {assetsOpen ? (
          <View style={styles.drawer}>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.row}>
              {categories.map((cat) => (
                <Pressable
                  key={cat.id}
                  onPress={() => handleSelectCategory(cat.id)}
                  style={[styles.button, selectedCategoryId === cat.id && styles.buttonActive]}
                >
                  <Text style={styles.buttonText}>{cat.name}</Text>
                </Pressable>
              ))}
            </ScrollView>

            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.row}>
              <Pressable
                key={ALL_SUBCATEGORIES}
                onPress={() => setSelectedSubcategoryId(ALL_SUBCATEGORIES)}
                style={[
                  styles.subButton,
                  selectedSubcategoryId === ALL_SUBCATEGORIES && styles.buttonActive,
                ]}
              >
                <Text style={styles.buttonText}>All Subcategories</Text>
              </Pressable>
              {subcategories.map((sub) => (
                <Pressable
                  key={sub.id}
                  onPress={() => setSelectedSubcategoryId(sub.id)}
                  style={[styles.subButton, selectedSubcategoryId === sub.id && styles.buttonActive]}
                >
                  <Text style={styles.buttonText}>{sub.name}</Text>
                </Pressable>
              ))}
            </ScrollView>

            <Text style={styles.countText}>
              Showing {visibleIcons.length} {visibleIcons.length === 1 ? 'icon' : 'icons'}
            </Text>

            <ScrollView
              style={styles.iconPanel}
              contentContainerStyle={styles.iconGrid}
              nestedScrollEnabled
              showsVerticalScrollIndicator
            >
              {visibleIcons.map((icon) => (
                <Pressable
                  key={icon.id}
                  onPress={() => {
                    session.selectIcon(icon.id);
                    setMovingAnchorId(null);
                    setAssetsOpen(false);
                    setStatusMessage(`Selected ${icon.name} — focus reticle and tap Apply Asset.`);
                  }}
                  style={[
                    styles.iconCard,
                    snapshot.selectedIconId === icon.id && styles.buttonActive,
                  ]}
                >
                  <Image source={icon.source} style={styles.iconImage} resizeMode="contain" />
                  <Text style={styles.iconLabel} numberOfLines={2}>
                    {icon.name}
                  </Text>
                  {icon.subtitle ? (
                    <Text style={styles.iconSubtitle} numberOfLines={2}>
                      {icon.subtitle}
                    </Text>
                  ) : null}
                </Pressable>
              ))}
            </ScrollView>
          </View>
        ) : null}

        {lastCapture ? (
          <View style={styles.previewBox}>
            <Image
              source={{ uri: lastCapture.imageUri }}
              style={styles.capturedThumb}
              resizeMode="contain"
            />
            <ScrollView style={styles.metaScroll}>
              <Text style={styles.metaText}>
                {JSON.stringify(
                  {
                    fileName: lastCapture.fileName,
                    mimeType: lastCapture.mimeType,
                    width: lastCapture.width,
                    height: lastCapture.height,
                    stamped: lastCapture.stamped,
                    processingStatus: lastCapture.processingStatus,
                    locationStatus: lastCapture.locationStatus,
                    locationStamp: lastCapture.locationStamp,
                    assets: lastCapture.assets,
                  },
                  null,
                  2,
                )}
              </Text>
            </ScrollView>
          </View>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#000' },
  arView: { flex: 1 },
  reticleOverlay: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: '38%',
    alignItems: 'center',
    transform: [{ translateY: -17 }],
  },
  reticle: {
    width: 34,
    height: 34,
    borderRadius: 17,
    borderWidth: 2.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  reticleSearching: { borderColor: '#e2e8f0' },
  reticleReady: { borderColor: '#22c55e' },
  reticleUnavailable: { borderColor: '#f59e0b', opacity: 0.7 },
  reticleDot: { width: 5, height: 5, borderRadius: 2.5 },
  dotSearching: { backgroundColor: '#e2e8f0' },
  dotReady: { backgroundColor: '#22c55e' },
  dotUnavailable: { backgroundColor: '#f59e0b' },
  reticleBadge: {
    marginTop: 6,
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 10,
    overflow: 'hidden',
    backgroundColor: 'rgba(15,23,42,0.78)',
    color: '#f8fafc',
    fontSize: 10,
    fontWeight: '600',
  },
  hud: {
    position: 'absolute',
    bottom: 14,
    left: 10,
    right: 10,
    padding: 10,
    borderRadius: 10,
    backgroundColor: 'rgba(15,23,42,0.88)',
    gap: 6,
    maxHeight: '46%',
  },
  drawer: { gap: 6 },
  text: { color: '#fff', fontSize: 11 },
  row: { flexDirection: 'row', gap: 6, alignItems: 'center', flexWrap: 'wrap' },
  button: {
    paddingHorizontal: 9,
    paddingVertical: 6,
    borderRadius: 6,
    backgroundColor: '#334155',
  },
  applyButton: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 6,
    backgroundColor: '#16a34a',
  },
  subButton: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
    backgroundColor: '#1e293b',
  },
  buttonActive: { backgroundColor: '#2563eb' },
  buttonDisabled: { opacity: 0.38 },
  buttonText: { color: '#fff', fontSize: 10, fontWeight: '600' },
  countText: { color: '#94a3b8', fontSize: 10, fontWeight: '600' },
  iconPanel: { maxHeight: 140 },
  iconGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, paddingBottom: 4 },
  iconCard: {
    width: 82,
    padding: 5,
    borderRadius: 6,
    backgroundColor: '#1e293b',
    alignItems: 'center',
    gap: 3,
  },
  iconImage: { width: 44, height: 44, backgroundColor: '#fff', borderRadius: 4 },
  iconLabel: { color: '#fff', fontSize: 9, fontWeight: '600', textAlign: 'center' },
  iconSubtitle: { color: '#cbd5e1', fontSize: 8, textAlign: 'center' },
  previewBox: {
    flexDirection: 'row',
    gap: 8,
    height: 92,
    backgroundColor: '#020617',
    borderRadius: 6,
    padding: 6,
  },
  capturedThumb: { width: 78, height: 80, backgroundColor: '#000' },
  metaScroll: { flex: 1 },
  metaText: { color: '#cbd5e1', fontSize: 9, fontFamily: 'monospace' },
});
