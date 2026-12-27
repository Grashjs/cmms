import { useEffect, useRef, useState } from 'react';
import type { ComponentProps, ReactNode, RefObject } from 'react';
import {
  AccessibilityInfo,
  Animated,
  BackHandler,
  ScrollView,
  StyleSheet,
  View
} from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { Button, Portal, Text, useTheme } from 'react-native-paper';
import { SafeAreaView } from 'react-native-safe-area-context';

export function OfflineIntroOverlay({
  icon,
  title,
  description,
  detail,
  highlight,
  highlightAnchor,
  hint,
  dismissLabel,
  onDismiss,
  onLayout
}: {
  icon?: ComponentProps<typeof MaterialCommunityIcons>['name'];
  title?: string;
  description?: string;
  detail?: string;
  highlight: ReactNode;
  highlightAnchor?: RefObject<View | null>;
  hint?: string;
  dismissLabel: string;
  onDismiss: () => void;
  onLayout?: () => void;
}) {
  const { colors } = useTheme();
  const [progress] = useState(() => new Animated.Value(0));
  const [scale] = useState(() => new Animated.Value(1));
  const viewportRef = useRef<View>(null);
  const [highlightTop, setHighlightTop] = useState<number>();
  const anchored = highlightTop !== undefined;

  const positionHighlight = () => {
    const viewport = viewportRef.current;
    const anchor = highlightAnchor?.current;
    if (!viewport || !anchor) return;

    viewport.measureInWindow((_, viewportY) => {
      anchor.measureInWindow((_, y, width) => {
        if (viewportRef.current !== viewport || width <= 0) return;
        setHighlightTop(Math.max(0, y - viewportY));
      });
    });
  };

  useEffect(() => {
    let current = true;
    let animation: Animated.CompositeAnimation | undefined;
    void AccessibilityInfo.isReduceMotionEnabled().then(
      (reducedMotion) => {
        if (!current) return;
        if (reducedMotion) {
          progress.setValue(1);
          return;
        }

        animation = Animated.parallel([
          Animated.timing(progress, {
            toValue: 1,
            duration: 280,
            useNativeDriver: true
          }),
          Animated.sequence([
            Animated.delay(320),
            Animated.timing(scale, {
              toValue: 1.045,
              duration: 180,
              useNativeDriver: true
            }),
            Animated.spring(scale, {
              toValue: 1,
              speed: 13,
              bounciness: 8,
              useNativeDriver: true
            })
          ])
        ]);
        animation.start();
      },
      () => {
        if (current) progress.setValue(1);
      }
    );
    return () => {
      current = false;
      animation?.stop();
    };
  }, [progress, scale]);

  useEffect(() => {
    const subscription = BackHandler.addEventListener(
      'hardwareBackPress',
      () => {
        onDismiss();
        return true;
      }
    );
    return () => subscription.remove();
  }, [onDismiss]);

  const highlightSurface = [
    styles.highlight,
    { backgroundColor: colors.surface, borderColor: colors.primary }
  ];

  return (
    <Portal>
      <View
        accessibilityViewIsModal
        aria-modal
        onAccessibilityEscape={onDismiss}
        style={styles.overlay}
      >
        <SafeAreaView style={styles.safeArea}>
          <View
            ref={viewportRef}
            collapsable={false}
            onLayout={highlightAnchor ? positionHighlight : undefined}
            style={styles.safeArea}
          >
            <ScrollView
              automaticallyAdjustContentInsets={
                highlightAnchor ? false : undefined
              }
              contentContainerStyle={[
                styles.scrollContent,
                anchored && styles.anchoredContent
              ]}
            >
              <Animated.View
                onLayout={onLayout}
                style={[
                  styles.body,
                  anchored && [
                    styles.anchoredBody,
                    { marginTop: highlightTop }
                  ],
                  {
                    opacity: progress,
                    transform: [
                      {
                        translateY: progress.interpolate({
                          inputRange: [0, 1],
                          outputRange: [12, 0]
                        })
                      }
                    ]
                  }
                ]}
              >
                {icon && (
                  <View
                    accessibilityElementsHidden
                    importantForAccessibility="no-hide-descendants"
                    style={[
                      styles.icon,
                      { backgroundColor: colors.primaryContainer }
                    ]}
                  >
                    <MaterialCommunityIcons
                      name={icon}
                      size={28}
                      color="#fff"
                    />
                  </View>
                )}
                {title && (
                  <Text
                    accessibilityRole="header"
                    variant="headlineSmall"
                    style={[styles.text, styles.title]}
                  >
                    {title}
                  </Text>
                )}
                {description && (
                  <Text variant="bodyLarge" style={styles.text}>
                    {description}
                  </Text>
                )}
                {detail && (
                  <Text
                    variant="bodyMedium"
                    style={[styles.text, styles.detail]}
                  >
                    {detail}
                  </Text>
                )}
                <Animated.View
                  style={[
                    !anchored && highlightSurface,
                    { transform: [{ scale }] }
                  ]}
                >
                  {anchored && (
                    <View
                      pointerEvents="none"
                      style={[highlightSurface, styles.anchoredSurface]}
                    />
                  )}
                  {highlight}
                </Animated.View>
                {hint && (
                  <Text variant="bodyLarge" style={[styles.text, styles.hint]}>
                    {hint}
                  </Text>
                )}
                <Button onPress={onDismiss} textColor="#fff">
                  {dismissLabel}
                </Button>
              </Animated.View>
            </ScrollView>
          </View>
        </SafeAreaView>
      </View>
    </Portal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(9, 13, 29, 0.88)'
  },
  safeArea: { flex: 1 },
  scrollContent: {
    flexGrow: 1,
    justifyContent: 'center',
    paddingHorizontal: 24,
    paddingVertical: 24
  },
  body: { alignSelf: 'center', width: '100%', maxWidth: 440, gap: 14 },
  anchoredContent: {
    justifyContent: 'flex-start',
    paddingHorizontal: 0,
    paddingVertical: 0,
    paddingBottom: 24
  },
  anchoredBody: { maxWidth: '100%' },
  icon: {
    alignSelf: 'center',
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 28,
    height: 56,
    width: 56
  },
  text: { color: '#fff', textAlign: 'center' },
  title: { fontWeight: '700' },
  detail: { color: '#d8def0' },
  highlight: { borderRadius: 24, borderWidth: 2, marginTop: 10 },
  anchoredSurface: {
    ...StyleSheet.absoluteFillObject,
    left: 12,
    right: 12,
    marginTop: 0
  },
  hint: { paddingHorizontal: 24 }
});
