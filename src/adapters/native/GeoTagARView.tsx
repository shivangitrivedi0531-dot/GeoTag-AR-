import React, { useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import {
  ViroARScene,
  ViroARSceneNavigator,
  ViroImage,
  ViroMaterials,
  ViroNode,
  ViroQuad,
  ViroText,
  type ViroTrackingReason,
  type ViroTrackingState,
} from '@reactvision/react-viro';
import type { GeoTagARSession } from '../../core/session';
import type { ARIconDefinition, ARSessionSnapshot, HitTestResult, PlacedAnchor } from '../../core/types';
import type { ViroARAdapter } from './ViroARAdapter';

const LABEL_BG_MATERIAL = 'geotagLabelBackdrop';
const CARD_BG_MATERIAL = 'geotagIconCardBackdrop';
const PIN_BG_MATERIAL = 'geotagAnchorPinBackdrop';

let materialsInitialized = false;
function ensureLabelMaterial(): void {
  if (materialsInitialized) return;
  ViroMaterials.createMaterials({
    [LABEL_BG_MATERIAL]: {
      diffuseColor: '#0F172A',
      lightingModel: 'Constant',
    },
    [CARD_BG_MATERIAL]: {
      diffuseColor: '#FFFFFF',
      lightingModel: 'Constant',
    },
    [PIN_BG_MATERIAL]: {
      diffuseColor: '#22C55E',
      lightingModel: 'Constant',
    },
  });
  materialsInitialized = true;
}

interface GeoTagARSceneProps {
  adapter: ViroARAdapter;
  iconMap: Map<string, ARIconDefinition>;
  anchors: readonly PlacedAnchor[];
  previewEnabled: boolean;
  previewIcon: ARIconDefinition | null;
  previewPose: HitTestResult | null;
}

/**
 * Renders an icon and its original name label inside a single anchored ViroNode
 * so both remain spatially locked together as the camera moves.
 */
function AnchoredIconWithLabel({
  icon,
  nodeKey,
  position,
  scale,
  opacity = 1,
}: {
  icon: ARIconDefinition;
  nodeKey: string;
  position: readonly [number, number, number];
  scale: readonly [number, number, number];
  opacity?: number;
}): React.JSX.Element {
  return (
    <ViroNode
      key={nodeKey}
      position={[position[0], position[1], position[2]]}
      rotation={[0, 0, 0]}
      scale={[scale[0], scale[1], scale[2]]}
      transformBehaviors={['billboardY']}
    >
      {/* Base pin anchored at local X/Y origin (0,0) = exact physical hit point */}
      <ViroQuad
        width={0.12}
        height={0.12}
        position={[0, 0, 0.015]}
        renderingOrder={1}
        opacity={opacity}
        materials={[PIN_BG_MATERIAL]}
      />
      <ViroQuad
        width={1.42}
        height={0.36}
        position={[0, 0.24, 0]}
        renderingOrder={0}
        opacity={opacity}
        materials={[LABEL_BG_MATERIAL]}
      />
      <ViroText
        text={icon.name}
        width={1.32}
        height={0.32}
        position={[0, 0.24, 0.03]}
        renderingOrder={2}
        opacity={opacity}
        maxLines={2}
        textLineBreakMode="WordWrap"
        textClipMode="ClipToBounds"
        style={labelTextStyle}
      />
      <ViroQuad
        width={1.06}
        height={1.06}
        position={[0, 0.96, 0]}
        renderingOrder={0}
        opacity={opacity}
        materials={[CARD_BG_MATERIAL]}
      />
      <ViroImage
        source={icon.source}
        width={0.96}
        height={0.96}
        position={[0, 0.96, 0.03]}
        renderingOrder={2}
        opacity={opacity}
        resizeMode="ScaleToFit"
      />
    </ViroNode>
  );
}

const labelTextStyle = {
  fontFamily: 'System',
  fontSize: 16,
  fontWeight: '700' as const,
  color: '#FFFFFF',
  textAlign: 'center' as const,
  textAlignVertical: 'center' as const,
};

function GeoTagARSceneContent({
  adapter,
  iconMap,
  anchors,
  previewEnabled,
  previewIcon,
  previewPose,
}: GeoTagARSceneProps): React.JSX.Element {
  const sceneRef = useRef<ViroARScene | null>(null);

  useEffect(() => {
    ensureLabelMaterial();
    adapter.attachScene(sceneRef.current);
    return () => {
      adapter.attachScene(null);
    };
  }, [adapter]);

  const onTrackingUpdated = (state: ViroTrackingState, reason: ViroTrackingReason) => {
    adapter.handleTrackingUpdated(state, reason);
  };

  return (
    <ViroARScene
      ref={sceneRef}
      anchorDetectionTypes={['PlanesHorizontal', 'PlanesVertical']}
      onTrackingUpdated={onTrackingUpdated}
    >
      {/* Direct children of ViroARScene so Viro binds each icon+label group to a native anchor */}
      {anchors.map((anchor) => {
        const icon = iconMap.get(anchor.iconId);
        if (!icon) return null;
        return (
          <AnchoredIconWithLabel
            key={`${anchor.anchorId}-${anchor.updatedAtIso}`}
            nodeKey={`${anchor.anchorId}-${anchor.updatedAtIso}`}
            icon={icon}
            position={anchor.position}
            scale={anchor.scale}
          />
        );
      })}

      {/* Translucent preview icon + name at latest hit-test pose prior to confirmation */}
      {previewEnabled && previewIcon && previewPose ? (
        <AnchoredIconWithLabel
          key={`preview-${previewIcon.id}`}
          nodeKey={`preview-${previewIcon.id}`}
          icon={previewIcon}
          position={previewPose.position}
          scale={previewIcon.defaultScale ?? [0.3, 0.3, 0.3]}
          opacity={0.65}
        />
      ) : null}
    </ViroARScene>
  );
}

export interface GeoTagARViewProps {
  session: GeoTagARSession;
  adapter: ViroARAdapter;
  style?: StyleProp<ViewStyle>;
  autofocus?: boolean;
}

/**
 * Shared React Native AR surface for Android (ARCore) and iOS (ARKit).
 * Renders the live camera feed, placed anchored icon+label pairs, and preview.
 */
export function GeoTagARView({
  session,
  adapter,
  style,
  autofocus = true,
}: GeoTagARViewProps): React.JSX.Element {
  const navigatorRef = useRef<ViroARSceneNavigator | null>(null);
  const [snapshot, setSnapshot] = useState<ARSessionSnapshot>(() => session.getSnapshot());

  const iconMap = useMemo(() => {
    const map = new Map<string, ARIconDefinition>();
    for (const icon of session.getIcons()) {
      map.set(icon.id, icon);
    }
    return map;
  }, [session]);

  useEffect(() => {
    adapter.attachNavigator(navigatorRef.current?.arSceneNavigator ?? null);
    return () => {
      adapter.attachNavigator(null);
    };
  }, [adapter]);

  useEffect(() => {
    return session.subscribe({
      onStateChange: (next) => setSnapshot(next),
    });
  }, [session]);

  const previewIcon = snapshot.selectedIconId
    ? (iconMap.get(snapshot.selectedIconId) ?? null)
    : null;

  const initialSceneComponent = useMemo(() => {
    return () => (
      <GeoTagARSceneContent
        adapter={adapter}
        iconMap={iconMap}
        anchors={snapshot.anchors}
        previewEnabled={snapshot.previewEnabled}
        previewIcon={previewIcon}
        previewPose={snapshot.previewPose}
      />
    );
  }, [
    adapter,
    iconMap,
    snapshot.anchors,
    snapshot.previewEnabled,
    previewIcon,
    snapshot.previewPose,
  ]);

  return (
    <View
      style={[styles.container, style]}
      onLayout={(e) => {
        const { width, height } = e.nativeEvent.layout;
        adapter.setViewportSize(width, height);
      }}
    >
      <ViroARSceneNavigator
        ref={navigatorRef}
        autofocus={autofocus}
        worldAlignment="Gravity"
        initialScene={{ scene: initialSceneComponent }}
        style={styles.navigator}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#000000',
  },
  navigator: {
    flex: 1,
  },
});
