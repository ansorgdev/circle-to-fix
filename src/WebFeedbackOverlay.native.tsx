import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  DEFAULT_NATIVE_FEEDBACK_ENDPOINT,
  NATIVE_DOCK_MORPH_DURATION_MS,
  NATIVE_DOCK_REVEAL_FALLBACK_MS,
  NativeDockMorphStartTransform,
  NativePoint,
  NativeScreenMetrics,
  NativeSize,
  NativeStroke,
  PILL_ARMED_SIZE,
  PILL_ARM_ANIM_DURATION_MS,
  PILL_DEFAULT_BOTTOM,
  PILL_DISARM_ANIM_DURATION_MS,
  PILL_DRAG_SLOP_PX,
  PILL_HEIGHT,
  PILL_IDLE_DEFAULT_WIDTH,
  PILL_IDLE_RING_SIZE,
  PILL_SAFE_TOP,
  RNGHGestureBuilderLike,
  ViewShotModuleLike,
  appendStrokePoint,
  buildNativeDrawPanGesture,
  buildNativeFeedbackPayload,
  buildNativePillGesture,
  clampPillPosition,
  computeDefaultPillPosition,
  computeDockMorphStartTransform,
  computeNativeDockBottomOffset,
  computePillMorphOriginOffset,
  estimateInitialKeyboardHeight,
  extractGesturePoint,
  finalizeNativeStroke,
  readNativeEnvEndpoint,
  readNativeEnvToken,
  repositionPillForSizeChange,
  resolveDockAnimationDuration,
  resolvePillDragStartPosition,
  resolveSafeOverlaySize,
  resolveViewShotModule,
  sanitizeWindowSize,
  shouldUpdateDockLift,
  strokeToSvgPath,
} from './nativeOverlay';
import {
  FeedbackSubmitMode,
  fetchFeedbackCapabilities,
  formatShortThreadId,
} from './feedbackClient';
import {
  TOUCH_MIN_STROKE_DISTANCE_PX,
  shouldShowTouchTrigger,
} from './touchOverlay';
import { WebFeedbackOverlayProps, isDevEnvironment } from './types';

interface RNEventSubscription {
  remove?: () => void;
}

interface RNWindowDimensions {
  width: number;
  height: number;
  scale: number;
}

interface RNPanResponderGestureEvent {
  nativeEvent: {
    locationX?: number;
    locationY?: number;
    pageX?: number;
    pageY?: number;
  };
}

interface RNPanResponderInstance {
  panHandlers: Record<string, unknown>;
}

interface RNKeyboardEvent {
  duration?: number;
  endCoordinates?: {
    height?: number;
  };
}

interface RNAnimatedValue {
  setValue: (value: number) => void;
  stopAnimation?: (callback?: (value: number) => void) => void;
  interpolate: (config: {
    inputRange: number[];
    outputRange: number[] | string[];
    extrapolate?: 'extend' | 'clamp' | 'identity';
  }) => unknown;
}

interface RNCompositeAnimation {
  start: (callback?: (result: { finished: boolean }) => void) => void;
  stop: () => void;
}

interface ReactNativeModule {
  View: React.ComponentType<Record<string, unknown>>;
  Text: React.ComponentType<Record<string, unknown>>;
  TextInput: React.ComponentType<Record<string, unknown>>;
  Pressable: React.ComponentType<Record<string, unknown>>;
  StyleSheet: {
    absoluteFillObject: Record<string, unknown>;
  };
  Dimensions: {
    get: (dim: 'window' | 'screen') => RNWindowDimensions;
    addEventListener: (
      type: 'change',
      handler: (payload: { window: RNWindowDimensions }) => void
    ) => RNEventSubscription | void;
  };
  Keyboard: {
    addListener: (
      eventName: string,
      callback: (e: RNKeyboardEvent) => void
    ) => RNEventSubscription;
    dismiss: () => void;
  };
  Platform: {
    OS: string;
  };
  StatusBar?: {
    currentHeight?: number;
  };
  PanResponder: {
    create: (config: Record<string, unknown>) => RNPanResponderInstance;
  };
  InteractionManager?: {
    runAfterInteractions?: (task: () => void) => { cancel?: () => void };
  };
  Animated?: {
    Value: new (value: number) => RNAnimatedValue;
    View: React.ComponentType<Record<string, unknown>>;
    Text?: React.ComponentType<Record<string, unknown>>;
    timing: (
      value: RNAnimatedValue,
      config: {
        toValue: number;
        duration?: number;
        easing?: (value: number) => number;
        useNativeDriver: boolean;
      }
    ) => RNCompositeAnimation;
    parallel: (animations: RNCompositeAnimation[]) => RNCompositeAnimation;
  };
  Easing?: {
    bezier?: (
      x1: number,
      y1: number,
      x2: number,
      y2: number
    ) => (value: number) => number;
  };
  AccessibilityInfo?: {
    isReduceMotionEnabled?: () => Promise<boolean>;
    addEventListener?: (
      eventName: string,
      handler: (enabled: boolean) => void
    ) => RNEventSubscription | void;
  };
}

interface ReactNativeSvgModule {
  Svg?: React.ComponentType<Record<string, unknown>>;
  Path?: React.ComponentType<Record<string, unknown>>;
  G?: React.ComponentType<Record<string, unknown>>;
  default?: React.ComponentType<Record<string, unknown>>;
}

interface ResolvedSvgModule {
  Svg: React.ComponentType<Record<string, unknown>>;
  Path: React.ComponentType<Record<string, unknown>>;
  G?: React.ComponentType<Record<string, unknown>>;
}

interface ResolvedGestureHandlerModule {
  Gesture: RNGHGestureBuilderLike;
  GestureDetector: React.ComponentType<{
    gesture: unknown;
    children?: React.ReactNode;
  }>;
}

let cachedRN: ReactNativeModule | null = null;
let cachedSvg: ResolvedSvgModule | null = null;
let cachedRNGH: ResolvedGestureHandlerModule | null = null;
let cachedViewShot: ViewShotModuleLike | null = null;
let rnghLoadPromise: Promise<ResolvedGestureHandlerModule | null> | null = null;
let svgLoadPromise: Promise<ResolvedSvgModule | null> | null = null;
let viewShotLoadPromise: Promise<ViewShotModuleLike | null> | null = null;

async function loadReactNative(): Promise<ReactNativeModule | null> {
  if (cachedRN) return cachedRN;
  try {
    // @ts-expect-error -- optional peer dependency resolved at runtime in React Native
    const mod = (await import('react-native')) as
      | (ReactNativeModule & { default?: ReactNativeModule })
      | null
      | undefined;
    const resolved = mod?.View ? mod : mod?.default;
    if (resolved && resolved.View && resolved.Text && resolved.PanResponder) {
      cachedRN = resolved;
      return resolved;
    }
  } catch {
    // React Native runtime not available (e.g. pure Node test/import)
  }
  return null;
}

async function loadReactNativeSvg(): Promise<ResolvedSvgModule | null> {
  if (cachedSvg) return cachedSvg;
  if (!svgLoadPromise) {
    svgLoadPromise = (async () => {
      try {
        // @ts-expect-error -- optional peer dependency resolved at runtime in React Native
        const mod = (await import('react-native-svg')) as
          | ReactNativeSvgModule
          | null
          | undefined;
        const SvgComp = mod?.Svg ?? mod?.default;
        const PathComp = mod?.Path;
        if (SvgComp && PathComp) {
          return { Svg: SvgComp, Path: PathComp, G: mod?.G };
        }
      } catch {
        // react-native-svg not installed
      }
      return null;
    })();
  }
  const resolved = await svgLoadPromise;
  if (resolved) cachedSvg = resolved;
  return resolved;
}

async function loadGestureHandler(): Promise<ResolvedGestureHandlerModule | null> {
  if (cachedRNGH) return cachedRNGH;
  if (!rnghLoadPromise) {
    rnghLoadPromise = (async () => {
      try {
        // @ts-expect-error -- optional peer dependency resolved at runtime in React Native
        const mod = (await import('react-native-gesture-handler')) as
          | {
              Gesture?: RNGHGestureBuilderLike;
              GestureDetector?: ResolvedGestureHandlerModule['GestureDetector'];
              default?: {
                Gesture?: RNGHGestureBuilderLike;
                GestureDetector?: ResolvedGestureHandlerModule['GestureDetector'];
              };
            }
          | null
          | undefined;
        const resolved = mod?.Gesture ? mod : mod?.default;
        if (
          resolved?.Gesture &&
          typeof resolved.Gesture.Pan === 'function' &&
          typeof resolved.Gesture.Tap === 'function' &&
          resolved.GestureDetector
        ) {
          return {
            Gesture: resolved.Gesture,
            GestureDetector: resolved.GestureDetector,
          };
        }
      } catch {
        // react-native-gesture-handler not installed — fall back to PanResponder
      }
      return null;
    })();
  }
  const resolved = await rnghLoadPromise;
  if (resolved) cachedRNGH = resolved;
  return resolved;
}

async function loadViewShot(): Promise<ViewShotModuleLike | null> {
  if (cachedViewShot) return cachedViewShot;
  if (!viewShotLoadPromise) {
    viewShotLoadPromise = (async () => {
      try {
        // @ts-expect-error -- optional peer dependency resolved at runtime in React Native
        const mod: unknown = await import('react-native-view-shot');
        return resolveViewShotModule(mod);
      } catch {
        // react-native-view-shot not installed
      }
      return null;
    })();
  }
  const resolved = await viewShotLoadPromise;
  if (resolved) cachedViewShot = resolved;
  return resolved;
}

function waitForCaptureFrame(_rn: ReactNativeModule): Promise<void> {
  return new Promise<void>((resolve) => {
    let finished = false;
    const done = () => {
      if (finished) return;
      finished = true;
      resolve();
    };
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(done);
    } else {
      setTimeout(done, 16);
    }
  });
}

function extractTouchPoint(
  evt: RNPanResponderGestureEvent
): { x: number; y: number } | null {
  const ne = evt?.nativeEvent;
  if (!ne) return null;
  const x = typeof ne.locationX === 'number' ? ne.locationX : ne.pageX;
  const y = typeof ne.locationY === 'number' ? ne.locationY : ne.pageY;
  if (typeof x !== 'number' || typeof y !== 'number') return null;
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  return { x, y };
}

interface DrawLayerBoundaryProps {
  fallback: React.ReactNode;
  children: React.ReactNode;
}

interface DrawLayerBoundaryState {
  hasError: boolean;
}

class NativeDrawLayerErrorBoundary extends React.Component<
  DrawLayerBoundaryProps,
  DrawLayerBoundaryState
> {
  state: DrawLayerBoundaryState = { hasError: false };

  static getDerivedStateFromError(): DrawLayerBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(error: unknown) {
    console.error(
      '[circle-to-fix] draw layer error, falling back to PanResponder:',
      error
    );
  }

  render() {
    if (this.state.hasError) {
      return this.props.fallback;
    }
    return this.props.children;
  }
}

interface NativeDrawLayerProps {
  rn: ReactNativeModule;
  rnghMod: ResolvedGestureHandlerModule | null;
  drawPanGesture: unknown;
  panResponder: RNPanResponderInstance | null;
  windowBox: NativeSize;
}

function NativeDrawLayer({
  rn,
  rnghMod,
  drawPanGesture,
  panResponder,
  windowBox,
}: NativeDrawLayerProps) {
  const { View } = rn;
  const useRngh = Boolean(rnghMod && drawPanGesture);
  const mode = useRngh ? 'rngh' : 'panResponder';
  const safeWidth =
    Number.isFinite(windowBox.width) && windowBox.width > 0
      ? Math.round(windowBox.width)
      : 1;
  const safeHeight =
    Number.isFinite(windowBox.height) && windowBox.height > 0
      ? Math.round(windowBox.height)
      : 1;
  const lastLayoutKeyRef = useRef<string>('');

  useEffect(() => {
    console.log(
      '[circle-to-fix] draw layer mount ' +
        JSON.stringify({ mode, width: safeWidth, height: safeHeight })
    );
    return () => {
      console.log(
        '[circle-to-fix] draw layer unmount ' + JSON.stringify({ mode })
      );
    };
  }, [mode, safeWidth, safeHeight]);

  const handleSurfaceLayout = useCallback(
    (e: {
      nativeEvent?: {
        layout?: { x?: number; y?: number; width?: number; height?: number };
      };
    }) => {
      const l = e?.nativeEvent?.layout;
      if (!l) return;
      const key = `${mode}:${l.x},${l.y},${l.width},${l.height}`;
      if (key === lastLayoutKeyRef.current) return;
      lastLayoutKeyRef.current = key;
      console.log(
        '[circle-to-fix] draw layer layout ' +
          JSON.stringify({
            mode,
            x: l.x,
            y: l.y,
            width: l.width,
            height: l.height,
          })
      );
    },
    [mode]
  );

  const absSurfaceStyle = {
    position: 'absolute' as const,
    top: 0,
    left: 0,
    width: safeWidth,
    height: safeHeight,
    overflow: 'hidden' as const,
    backgroundColor: 'transparent',
  };

  const panResponderLayer = panResponder ? (
    <View
      collapsable={false}
      pointerEvents="auto"
      onLayout={handleSurfaceLayout}
      style={absSurfaceStyle}
      {...panResponder.panHandlers}
    />
  ) : null;

  if (!useRngh || !rnghMod) {
    return panResponderLayer;
  }

  return (
    <NativeDrawLayerErrorBoundary fallback={panResponderLayer}>
      <View
        collapsable={false}
        pointerEvents="auto"
        style={absSurfaceStyle}
      >
        <rnghMod.GestureDetector gesture={drawPanGesture}>
          <View
            collapsable={false}
            pointerEvents="auto"
            onLayout={handleSurfaceLayout}
            style={{
              width: safeWidth,
              height: safeHeight,
              backgroundColor: 'transparent',
            }}
          />
        </rnghMod.GestureDetector>
      </View>
    </NativeDrawLayerErrorBoundary>
  );
}

const PILL_BG_COLOR = 'rgba(14, 14, 18, 0.92)';

function NativeFeedbackOverlayInner({
  endpoint,
  token,
  getAppState,
  onCapture,
  zIndex = 99999,
  bottomOffset = 0,
  touchTrigger = 'auto',
  touchTriggerPosition = 'bottom-right',
  active,
  onActiveChange,
  dockPosition = 'auto',
}: WebFeedbackOverlayProps) {
  const [rn, setRn] = useState<ReactNativeModule | null>(() => cachedRN);
  const [svgMod, setSvgMod] = useState<ResolvedSvgModule | null>(
    () => cachedSvg
  );
  const [rnghMod, setRnghMod] = useState<ResolvedGestureHandlerModule | null>(
    () => cachedRNGH
  );

  useEffect(() => {
    if (!rn) {
      void loadReactNative().then((mod) => {
        if (mod) {
          setRn(mod);
          const win = mod.Dimensions.get('window');
          setScreen({
            width: win.width,
            height: win.height,
            scale: win.scale || 1,
          });
        }
      });
    }
    if (!svgMod) {
      void loadReactNativeSvg().then((mod) => {
        if (mod) setSvgMod(mod);
      });
    }
    if (!rnghMod) {
      void loadGestureHandler().then((mod) => {
        if (mod) {
          setRnghMod(mod);
          console.log('[circle-to-fix] RNGH gestures available');
        } else {
          console.log('[circle-to-fix] RNGH not available — PanResponder fallback');
        }
      });
    }
    if (!cachedViewShot) {
      void loadViewShot();
    }
  }, [rn, svgMod, rnghMod]);

  const [screen, setScreen] = useState<NativeScreenMetrics>(() => {
    if (!rn) return { width: 390, height: 844, scale: 2 };
    const win = rn.Dimensions.get('window');
    return {
      width: win.width,
      height: win.height,
      scale: win.scale || 1,
    };
  });
  const [keyboardHeight, setKeyboardHeight] = useState(0);
  const [uncontrolledArmed, setUncontrolledArmed] = useState(false);
  const [strokes, setStrokes] = useState<NativeStroke[]>([]);
  const [activeStroke, setActiveStroke] = useState<NativeStroke | null>(null);
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [submitMode, setSubmitMode] = useState<FeedbackSubmitMode | null>(null);
  const [capturing, setCapturing] = useState(false);
  const [dockRevealed, setDockRevealed] = useState(false);
  const [canSend, setCanSend] = useState(false);
  const [pillPosition, setPillPosition] = useState<NativePoint | null>(null);
  const [overlaySize, setOverlaySize] = useState<NativeSize>({
    width: 0,
    height: 0,
  });
  const [idlePillWidth, setIdlePillWidth] = useState<number>(
    PILL_IDLE_DEFAULT_WIDTH
  );
  const [toast, setToast] = useState<{
    kind: 'ok' | 'err';
    text: string;
  } | null>(null);

  const isControlledActive = active !== undefined;
  const isArmed = isControlledActive ? Boolean(active) : uncontrolledArmed;
  const hasStrokes = strokes.length > 0;
  const canDraw = (isArmed || hasStrokes) && !saving && !capturing;
  // Mount the dock only once the first stroke capture completes so the dock
  // never appears during the initial capture frame; on subsequent recaptures
  // (2nd stroke / Undo), keep the dock mounted but hidden via opacity:0 so
  // TextInput doesn't unmount and bounce the keyboard.
  const dockMounted = hasStrokes && dockRevealed;
  // Keep the armed ✕ chip state alive until the dock actually mounts so the
  // chip stays at progress=1 and hands off smoothly into the dock morph.
  const armedPillActive = isArmed && !dockMounted;
  const dockAtTop = dockPosition === 'top';

  const currentPillSize: NativeSize = armedPillActive
    ? { width: PILL_ARMED_SIZE, height: PILL_ARMED_SIZE }
    : { width: idlePillWidth, height: PILL_HEIGHT };

  const windowBox: NativeSize = sanitizeWindowSize(screen);
  const layoutBox: NativeSize = resolveSafeOverlaySize(overlaySize, screen);

  const pillSafeTop =
    rn &&
    rn.Platform.OS === 'android' &&
    typeof rn.StatusBar?.currentHeight === 'number' &&
    Number.isFinite(rn.StatusBar.currentHeight) &&
    rn.StatusBar.currentHeight > 0
      ? Math.max(PILL_SAFE_TOP, Math.ceil(rn.StatusBar.currentHeight) + 12)
      : PILL_SAFE_TOP;

  const resolvedPillPos = pillPosition
    ? pillPosition
    : computeDefaultPillPosition(
        layoutBox,
        currentPillSize,
        touchTriggerPosition,
        bottomOffset,
        pillSafeTop
      );

  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const drawUpdateLoggedRef = useRef<boolean>(false);
  const strokesRef = useRef<NativeStroke[]>(strokes);
  const activeStrokeRef = useRef<NativeStroke | null>(activeStroke);
  const isArmedRef = useRef<boolean>(isArmed);
  const armedPillActiveRef = useRef<boolean>(armedPillActive);
  const keyboardHeightRef = useRef<number>(keyboardHeight);
  const svgModRef = useRef<ResolvedSvgModule | null>(svgMod);
  const screenRef = useRef<NativeScreenMetrics>(screen);
  const bottomOffsetRef = useRef<number>(bottomOffset);
  const idlePillWidthRef = useRef<number>(idlePillWidth);
  const currentPillSizeRef = useRef<NativeSize>(currentPillSize);
  const pillPositionRef = useRef<NativePoint | null>(pillPosition);
  const touchTriggerPositionRef = useRef(touchTriggerPosition);
  const resolvedPillPosRef = useRef<NativePoint>(resolvedPillPos);
  const pillDragStartRef = useRef<NativePoint | null>(null);
  const pillDragMovedRef = useRef<boolean>(false);
  const overlaySizeRef = useRef<NativeSize>(overlaySize);
  const pillSafeTopRef = useRef<number>(pillSafeTop);
  const pillLayoutRef = useRef<{
    x: number;
    y: number;
    width: number;
    height: number;
  } | null>(null);
  const prevArmedPillRef = useRef<boolean>(armedPillActive);
  const pillRepositionedForArmedRef = useRef<boolean>(armedPillActive);
  const reduceMotionRef = useRef<boolean>(false);
  const pillProgressAnimRef = useRef<RNAnimatedValue | null>(null);
  const pillMorphRunningRef = useRef<RNCompositeAnimation | null>(null);
  const dockMountedRef = useRef<boolean>(dockMounted);
  const dockRevealedRef = useRef<boolean>(dockRevealed);
  const dockAtTopRef = useRef<boolean>(dockAtTop);
  const savingRef = useRef<boolean>(saving);
  const dockBottomAnimRef = useRef<RNAnimatedValue | null>(null);
  const dockMorphAnimRef = useRef<RNAnimatedValue | null>(null);
  const dockMorphStartRef = useRef<NativeDockMorphStartTransform>({
    translateX: 0,
    translateY: 12,
    scaleX: 0.92,
    scaleY: 0.92,
  });
  const lastArmedPosRef = useRef<NativePoint | null>(null);
  const dockAnimRef = useRef<RNCompositeAnimation | null>(null);
  const dockMorphRunningRef = useRef<RNCompositeAnimation | null>(null);
  const dockRevealTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dockHandoffRafRef = useRef<number | null>(null);
  const noteInputFocusTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const noteInputRef = useRef<{ focus?: () => void } | null>(null);
  const lastKeyboardHeightRef = useRef<number>(0);
  const toastOpacityAnimRef = useRef<RNAnimatedValue | null>(null);
  const dockTargetBottomRef = useRef<number>(
    computeNativeDockBottomOffset(bottomOffset, 0, rn?.Platform.OS ?? 'unknown')
  );
  const captureGenRef = useRef<number>(0);
  const cachedCaptureRef = useRef<{
    generation: number;
    imageDataUrl: string | null;
    captureError: string | null;
  } | null>(null);
  const pendingCaptureRef = useRef<Promise<{
    generation: number;
    imageDataUrl: string | null;
    captureError: string | null;
  }> | null>(null);

  if (rn?.Animated && !pillProgressAnimRef.current) {
    pillProgressAnimRef.current = new rn.Animated.Value(
      armedPillActive ? 1 : 0
    );
  }
  if (rn?.Animated && !dockBottomAnimRef.current) {
    const initialBase = computeNativeDockBottomOffset(
      bottomOffset,
      0,
      rn.Platform.OS
    );
    dockBottomAnimRef.current = new rn.Animated.Value(initialBase);
    dockMorphAnimRef.current = new rn.Animated.Value(0);
    dockTargetBottomRef.current = initialBase;
  }
  if (rn?.Animated && !toastOpacityAnimRef.current) {
    toastOpacityAnimRef.current = new rn.Animated.Value(0);
  }

  strokesRef.current = strokes;
  activeStrokeRef.current = activeStroke;
  isArmedRef.current = isArmed;
  armedPillActiveRef.current = armedPillActive;
  dockMountedRef.current = dockMounted;
  dockRevealedRef.current = dockRevealed;
  dockAtTopRef.current = dockAtTop;
  savingRef.current = saving;
  keyboardHeightRef.current = keyboardHeight;
  svgModRef.current = svgMod;
  screenRef.current = screen;
  bottomOffsetRef.current = bottomOffset;
  idlePillWidthRef.current = idlePillWidth;
  currentPillSizeRef.current = currentPillSize;
  pillPositionRef.current = pillPosition;
  touchTriggerPositionRef.current = touchTriggerPosition;
  resolvedPillPosRef.current = resolvedPillPos;
  overlaySizeRef.current = overlaySize;
  pillSafeTopRef.current = pillSafeTop;

  useEffect(() => {
    if (!rn?.AccessibilityInfo) return;
    let mounted = true;
    if (typeof rn.AccessibilityInfo.isReduceMotionEnabled === 'function') {
      void rn.AccessibilityInfo.isReduceMotionEnabled()
        .then((enabled) => {
          if (mounted) reduceMotionRef.current = Boolean(enabled);
        })
        .catch(() => {});
    }
    const sub = rn.AccessibilityInfo.addEventListener?.(
      'reduceMotionChanged',
      (enabled: boolean) => {
        reduceMotionRef.current = Boolean(enabled);
      }
    );
    return () => {
      mounted = false;
      sub?.remove?.();
    };
  }, [rn]);

  useLayoutEffect(() => {
    const prevArmed = prevArmedPillRef.current;
    if (prevArmed === armedPillActive) return;
    prevArmedPillRef.current = armedPillActive;

    if (
      pillPositionRef.current &&
      pillRepositionedForArmedRef.current !== armedPillActive
    ) {
      const fromSize: NativeSize = prevArmed
        ? { width: PILL_ARMED_SIZE, height: PILL_ARMED_SIZE }
        : { width: idlePillWidthRef.current, height: PILL_HEIGHT };
      const toSize: NativeSize = armedPillActive
        ? { width: PILL_ARMED_SIZE, height: PILL_ARMED_SIZE }
        : { width: idlePillWidthRef.current, height: PILL_HEIGHT };
      const box = resolveSafeOverlaySize(
        overlaySizeRef.current,
        screenRef.current
      );
      const nextPos = repositionPillForSizeChange(
        pillPositionRef.current,
        fromSize,
        toSize,
        box,
        bottomOffsetRef.current,
        pillSafeTopRef.current
      );
      pillPositionRef.current = nextPos;
      setPillPosition(nextPos);
    }
    pillRepositionedForArmedRef.current = armedPillActive;

    const anim = pillProgressAnimRef.current;
    pillMorphRunningRef.current?.stop();
    pillMorphRunningRef.current = null;

    if (!anim || !rn?.Animated) return;

    const targetValue = armedPillActive ? 1 : 0;

    // When leaving armed mode because the user drew a stroke (pill hides) or
    // under reduced motion, snap immediately instead of animating.
    if (
      reduceMotionRef.current ||
      (!armedPillActive && strokesRef.current.length > 0)
    ) {
      anim.setValue(targetValue);
      return;
    }

    const easing =
      typeof rn.Easing?.bezier === 'function'
        ? rn.Easing.bezier(0.22, 1, 0.36, 1)
        : undefined;

    const composite = rn.Animated.timing(anim, {
      toValue: targetValue,
      duration: armedPillActive
        ? PILL_ARM_ANIM_DURATION_MS
        : PILL_DISARM_ANIM_DURATION_MS,
      ...(easing ? { easing } : {}),
      useNativeDriver: true,
    });
    pillMorphRunningRef.current = composite;
    composite.start((result) => {
      if (result?.finished) {
        pillMorphRunningRef.current = null;
        console.log(
          '[circle-to-fix] pill morph complete ' +
            JSON.stringify({
              armed: armedPillActive,
              progress: targetValue,
              bg: PILL_BG_COLOR,
            })
        );
      }
    });
  }, [armedPillActive, rn]);

  useEffect(() => {
    if (onCapture) {
      setCanSend(false);
      return;
    }
    let cancelled = false;
    const resolvedEndpoint =
      endpoint ?? readNativeEnvEndpoint() ?? DEFAULT_NATIVE_FEEDBACK_ENDPOINT;
    const resolvedToken = token ?? readNativeEnvToken();
    void fetchFeedbackCapabilities(resolvedEndpoint, resolvedToken).then(
      (caps) => {
        if (!cancelled) {
          setCanSend(caps.canSend);
        }
      }
    );
    return () => {
      cancelled = true;
    };
  }, [endpoint, onCapture, token]);

  useEffect(() => {
    return () => {
      pillMorphRunningRef.current?.stop();
      dockAnimRef.current?.stop();
      dockMorphRunningRef.current?.stop();
      if (dockRevealTimerRef.current) {
        clearTimeout(dockRevealTimerRef.current);
        dockRevealTimerRef.current = null;
      }
      if (
        dockHandoffRafRef.current !== null &&
        typeof cancelAnimationFrame === 'function'
      ) {
        cancelAnimationFrame(dockHandoffRafRef.current);
        dockHandoffRafRef.current = null;
      }
      if (noteInputFocusTimerRef.current) {
        clearTimeout(noteInputFocusTimerRef.current);
        noteInputFocusTimerRef.current = null;
      }
    };
  }, []);

  const animateDockBottom = useCallback(
    (targetBottom: number, eventDurationMs?: number) => {
      const bottomAnim = dockBottomAnimRef.current;
      if (
        !dockMountedRef.current ||
        !rn?.Animated ||
        !bottomAnim ||
        dockAtTopRef.current
      ) {
        return;
      }
      if (!shouldUpdateDockLift(dockTargetBottomRef.current, targetBottom)) {
        return;
      }
      dockTargetBottomRef.current = targetBottom;
      dockAnimRef.current?.stop();
      dockAnimRef.current = null;

      const duration = resolveDockAnimationDuration(
        eventDurationMs,
        reduceMotionRef.current
      );
      if (duration === 0) {
        bottomAnim.setValue(targetBottom);
        return;
      }

      const easing =
        typeof rn.Easing?.bezier === 'function'
          ? rn.Easing.bezier(0.22, 1, 0.36, 1)
          : undefined;
      const anim = rn.Animated.timing(bottomAnim, {
        toValue: targetBottom,
        duration,
        ...(easing ? { easing } : {}),
        useNativeDriver: false,
      });
      dockAnimRef.current = anim;
      anim.start();
    },
    [rn]
  );

  useLayoutEffect(() => {
    const bottomAnim = dockBottomAnimRef.current;
    const morphAnim = dockMorphAnimRef.current;
    if (!rn?.Animated || !bottomAnim || !morphAnim) return;

    if (!dockMounted) {
      if (dockRevealTimerRef.current) {
        clearTimeout(dockRevealTimerRef.current);
        dockRevealTimerRef.current = null;
      }
      if (
        dockHandoffRafRef.current !== null &&
        typeof cancelAnimationFrame === 'function'
      ) {
        cancelAnimationFrame(dockHandoffRafRef.current);
        dockHandoffRafRef.current = null;
      }
      if (noteInputFocusTimerRef.current) {
        clearTimeout(noteInputFocusTimerRef.current);
        noteInputFocusTimerRef.current = null;
      }
      dockAnimRef.current?.stop();
      dockAnimRef.current = null;
      dockMorphRunningRef.current?.stop();
      dockMorphRunningRef.current = null;
      const baseBottom = computeNativeDockBottomOffset(
        bottomOffsetRef.current,
        0,
        rn.Platform.OS
      );
      dockTargetBottomRef.current = baseBottom;
      bottomAnim.setValue(baseBottom);
      morphAnim.setValue(0);
      return;
    }

    const easing =
      typeof rn.Easing?.bezier === 'function'
        ? rn.Easing.bezier(0.22, 1, 0.36, 1)
        : undefined;

    const initialKeyboard = dockAtTop
      ? 0
      : keyboardHeightRef.current > 0
        ? keyboardHeightRef.current
        : estimateInitialKeyboardHeight(
            screenRef.current.height,
            lastKeyboardHeightRef.current
          );
    const initialBottom = computeNativeDockBottomOffset(
      bottomOffsetRef.current,
      initialKeyboard,
      rn.Platform.OS
    );

    if (!dockAtTop) {
      // Pre-position the dock's layout `bottom` above the expected keyboard
      // height BEFORE focusing TextInput so Android's adjustPan never shifts
      // the app content or double-lifts the dock to the top of the screen.
      dockTargetBottomRef.current = initialBottom;
      bottomAnim.setValue(initialBottom);
    }

    const focusAfterMorph = () => {
      if (savingRef.current || !dockMountedRef.current) return;
      noteInputRef.current?.focus?.();
      // If no soft keyboard opens (e.g. hardware keyboard), settle cleanly back
      // to the resting bottom position.
      if (!dockAtTop && keyboardHeightRef.current === 0) {
        if (dockRevealTimerRef.current) {
          clearTimeout(dockRevealTimerRef.current);
        }
        dockRevealTimerRef.current = setTimeout(() => {
          dockRevealTimerRef.current = null;
          if (dockMountedRef.current && keyboardHeightRef.current === 0) {
            const baseBottom = computeNativeDockBottomOffset(
              bottomOffsetRef.current,
              0,
              rn.Platform.OS
            );
            animateDockBottom(baseBottom);
          }
        }, NATIVE_DOCK_REVEAL_FALLBACK_MS);
      }
    };

    dockMorphRunningRef.current?.stop();
    dockMorphRunningRef.current = null;
    if (reduceMotionRef.current) {
      morphAnim.setValue(1);
      noteInputFocusTimerRef.current = setTimeout(() => {
        noteInputFocusTimerRef.current = null;
        focusAfterMorph();
      }, 16);
    } else {
      morphAnim.setValue(0);
      const morphComposite = rn.Animated.timing(morphAnim, {
        toValue: 1,
        duration: NATIVE_DOCK_MORPH_DURATION_MS,
        ...(easing ? { easing } : {}),
        useNativeDriver: true,
      });
      dockMorphRunningRef.current = morphComposite;
      morphComposite.start((result) => {
        if (result?.finished) {
          dockMorphRunningRef.current = null;
          // Wait until the morph transform reaches translateY=0 before calling
          // focus() so Android adjustPan never sees the EditText translated
          // down near the bottom of the screen and pans the app behind it.
          focusAfterMorph();
        }
      });
    }
  }, [animateDockBottom, dockAtTop, dockMounted, rn]);

  const prevBottomOffsetRef = useRef<number>(bottomOffset);
  useEffect(() => {
    if (prevBottomOffsetRef.current === bottomOffset) return;
    prevBottomOffsetRef.current = bottomOffset;
    if (!dockMounted || dockAtTop || !rn) return;
    const targetBottom = computeNativeDockBottomOffset(
      bottomOffset,
      keyboardHeightRef.current > 0
        ? keyboardHeightRef.current
        : dockRevealTimerRef.current
          ? estimateInitialKeyboardHeight(
              screenRef.current.height,
              lastKeyboardHeightRef.current
            )
          : 0,
      rn.Platform.OS
    );
    animateDockBottom(targetBottom);
  }, [animateDockBottom, bottomOffset, dockAtTop, dockMounted, rn]);

  const dismissToast = useCallback(() => {
    if (toastTimerRef.current) {
      clearTimeout(toastTimerRef.current);
      toastTimerRef.current = null;
    }
    setToast(null);
  }, []);

  const setArmed = useCallback(
    (next: boolean) => {
      if (next === isArmedRef.current) return;
      if (next) {
        dismissToast();
      }
      if (!isControlledActive) {
        setUncontrolledArmed(next);
      }
      onActiveChange?.(next);
    },
    [dismissToast, isControlledActive, onActiveChange]
  );

  useEffect(() => {
    if (isArmed) {
      dismissToast();
    }
  }, [dismissToast, isArmed]);

  const showToast = useCallback(
    (kind: 'ok' | 'err', text: string) => {
      console.log(
        '[circle-to-fix] save toast ' + JSON.stringify({ kind, text })
      );
      setToast({ kind, text });
      const toastOpacity = toastOpacityAnimRef.current;
      if (toastOpacity && rn?.Animated) {
        if (reduceMotionRef.current) {
          toastOpacity.setValue(1);
        } else {
          toastOpacity.setValue(0);
          rn.Animated.timing(toastOpacity, {
            toValue: 1,
            duration: 160,
            useNativeDriver: true,
          }).start();
        }
      }
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
      toastTimerRef.current = setTimeout(() => {
        toastTimerRef.current = null;
        setToast(null);
      }, 4500);
    },
    [rn]
  );

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (!rn) return;
    const sub = rn.Dimensions.addEventListener('change', ({ window: win }) => {
      const nextScale = win.scale || 1;
      setScreen((prev) =>
        Math.round(prev.width) === Math.round(win.width) &&
        Math.round(prev.height) === Math.round(win.height) &&
        prev.scale === nextScale
          ? prev
          : {
              width: win.width,
              height: win.height,
              scale: nextScale,
            }
      );
    });
    return () => {
      sub?.remove?.();
    };
  }, [rn]);

  useEffect(() => {
    if (!rn) return;
    const isIOS = rn.Platform.OS === 'ios';
    const showEvent = isIOS ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent = isIOS ? 'keyboardWillHide' : 'keyboardDidHide';
    const showSub = rn.Keyboard.addListener(showEvent, (e) => {
      const h = e?.endCoordinates?.height;
      const nextHeight =
        typeof h === 'number' && Number.isFinite(h) ? Math.max(0, h) : 0;
      if (nextHeight > 0) {
        lastKeyboardHeightRef.current = nextHeight;
      }
      if (dockRevealTimerRef.current) {
        clearTimeout(dockRevealTimerRef.current);
        dockRevealTimerRef.current = null;
      }
      keyboardHeightRef.current = nextHeight;
      setKeyboardHeight((prev) =>
        Math.abs(prev - nextHeight) >= 1 ? nextHeight : prev
      );
      const nextBottom = computeNativeDockBottomOffset(
        bottomOffsetRef.current,
        nextHeight,
        rn.Platform.OS
      );
      animateDockBottom(nextBottom, e?.duration);
      if (nextHeight > 0) {
        console.log(
          '[circle-to-fix] keyboard show ' +
            JSON.stringify({
              platform: rn.Platform.OS,
              keyboardHeight: nextHeight,
              dockBottom: nextBottom,
            })
        );
      }
    });
    const hideSub = rn.Keyboard.addListener(hideEvent, (e) => {
      if (dockRevealTimerRef.current) {
        clearTimeout(dockRevealTimerRef.current);
        dockRevealTimerRef.current = null;
      }
      keyboardHeightRef.current = 0;
      setKeyboardHeight((prev) => (prev === 0 ? prev : 0));
      if (savingRef.current) return;
      const baseBottom = computeNativeDockBottomOffset(
        bottomOffsetRef.current,
        0,
        rn.Platform.OS
      );
      animateDockBottom(baseBottom, e?.duration);
    });
    return () => {
      showSub?.remove?.();
      hideSub?.remove?.();
    };
  }, [animateDockBottom, rn]);

  const clearAll = useCallback(() => {
    captureGenRef.current += 1;
    cachedCaptureRef.current = null;
    pendingCaptureRef.current = null;
    if (
      dockHandoffRafRef.current !== null &&
      typeof cancelAnimationFrame === 'function'
    ) {
      cancelAnimationFrame(dockHandoffRafRef.current);
      dockHandoffRafRef.current = null;
    }
    dockRevealedRef.current = false;
    setDockRevealed(false);
    setCapturing(false);
    strokesRef.current = [];
    activeStrokeRef.current = null;
    setStrokes([]);
    setActiveStroke(null);
    setNote('');
    setArmed(false);
    rn?.Keyboard.dismiss();
  }, [rn, setArmed]);

  const revealDockSmoothly = useCallback(() => {
    if (!rn || dockRevealedRef.current || strokesRef.current.length === 0) {
      return;
    }
    const isTop = dockAtTopRef.current;
    const initialKeyboard = isTop
      ? 0
      : keyboardHeightRef.current > 0
        ? keyboardHeightRef.current
        : estimateInitialKeyboardHeight(
            screenRef.current.height,
            lastKeyboardHeightRef.current
          );
    const initialBottom = computeNativeDockBottomOffset(
      bottomOffsetRef.current,
      initialKeyboard,
      rn.Platform.OS
    );

    // Pre-apply the lifted layout bottom and compute the morph start transform
    // BEFORE mounting DockOuterContainer so the very first render has the
    // exact pre-lifted position and morph origin (zero frame-1 jump).
    if (!isTop && dockBottomAnimRef.current) {
      dockTargetBottomRef.current = initialBottom;
      dockBottomAnimRef.current.setValue(initialBottom);
    }
    const box = resolveSafeOverlaySize(
      overlaySizeRef.current,
      screenRef.current
    );
    const morphStart = computeDockMorphStartTransform({
      armedPos: lastArmedPosRef.current,
      layoutBox: box,
      dockBottom: initialBottom,
      dockAtTop: isTop,
    });
    dockMorphStartRef.current = morphStart;

    console.log(
      '[circle-to-fix] dock reveal ' +
        JSON.stringify({
          initialKeyboard,
          cachedKeyboardHeight: lastKeyboardHeightRef.current,
          initialBottom,
          morphStart,
        })
    );

    dockRevealedRef.current = true;
    setDockRevealed(true);
  }, [rn]);

  const triggerStrokeCapture = useCallback(
    (reason: 'stroke' | 'undo') => {
      if (!rn) return null;
      const gen = captureGenRef.current + 1;
      captureGenRef.current = gen;
      setCapturing(true);

      console.log(
        '[circle-to-fix] capture start ' +
          JSON.stringify({
            reason,
            gen,
            strokes: strokesRef.current.length,
            dockWasMounted: dockRevealedRef.current,
          })
      );

      const promise = (async () => {
        let imageDataUrl: string | null = null;
        let captureError: string | null = null;
        try {
          const viewShot = cachedViewShot ?? (await loadViewShot());
          if (!viewShot) {
            captureError =
              'Missing react-native-view-shot — install it and rebuild your dev client to capture screenshots.';
          } else {
            await waitForCaptureFrame(rn);
            if (captureGenRef.current !== gen) {
              return { generation: gen, imageDataUrl: null, captureError: null };
            }
            imageDataUrl = await viewShot.captureScreen({
              format: 'png',
              result: 'base64',
            });
          }
        } catch (captureErr) {
          const rawErr =
            captureErr instanceof Error
              ? captureErr.message
              : 'Failed to capture screenshot';
          if (/rnviewshot|native module|cannot be null/i.test(rawErr)) {
            captureError =
              'react-native-view-shot native module unavailable — rebuild your Expo dev client.';
          } else {
            captureError = rawErr;
          }
        }

        const result = { generation: gen, imageDataUrl, captureError };
        if (captureGenRef.current === gen) {
          // Replace any previous in-memory capture with the latest snapshot.
          cachedCaptureRef.current = result;
          pendingCaptureRef.current = null;
          console.log(
            '[circle-to-fix] capture done ' +
              JSON.stringify({
                reason,
                gen,
                bytes: imageDataUrl?.length ?? 0,
                error: captureError,
              })
          );
          if (!savingRef.current) {
            setCapturing(false);
            if (!dockRevealedRef.current && strokesRef.current.length > 0) {
              // Wait one animation frame after capture resolves so the armed
              // chip restores cleanly and the morph runs on an idle UI frame
              // without hitching against captureScreen.
              if (typeof requestAnimationFrame === 'function') {
                dockHandoffRafRef.current = requestAnimationFrame(() => {
                  dockHandoffRafRef.current = null;
                  if (captureGenRef.current === gen && !savingRef.current) {
                    revealDockSmoothly();
                  }
                });
              } else {
                revealDockSmoothly();
              }
            }
          }
        }
        return result;
      })();

      pendingCaptureRef.current = promise;
      return promise;
    },
    [revealDockSmoothly, rn]
  );

  const startStroke = useCallback(
    (pt: NativePoint | null) => {
      if (!pt) return;
      dismissToast();
      const next: NativeStroke = [pt];
      activeStrokeRef.current = next;
      setActiveStroke(next);
    },
    [dismissToast]
  );

  const extendStroke = useCallback((pt: NativePoint | null) => {
    if (!pt) return;
    const next = appendStrokePoint(activeStrokeRef.current, pt);
    activeStrokeRef.current = next;
    setActiveStroke(next);
  }, []);

  const finishStroke = useCallback(() => {
    const current = activeStrokeRef.current;
    if (!current) return;
    activeStrokeRef.current = null;
    setActiveStroke(null);
    const nextStrokes = finalizeNativeStroke(
      strokesRef.current,
      current,
      TOUCH_MIN_STROKE_DISTANCE_PX
    );
    if (nextStrokes.length !== strokesRef.current.length) {
      strokesRef.current = nextStrokes;
      setStrokes(nextStrokes);
      void triggerStrokeCapture('stroke');
    }
  }, [triggerStrokeCapture]);

  const drawPanGesture = useMemo(() => {
    if (!rnghMod) return null;
    return buildNativeDrawPanGesture(
      rnghMod.Gesture,
      {
        onBegin: (evt) => {
          const pt = extractGesturePoint(evt);
          drawUpdateLoggedRef.current = false;
          console.log('[circle-to-fix] draw begin ' + JSON.stringify(pt));
          startStroke(pt);
        },
        onStart: (evt) => {
          const pt = extractGesturePoint(evt);
          console.log('[circle-to-fix] draw start ' + JSON.stringify(pt));
          extendStroke(pt);
        },
        onUpdate: (evt) => {
          const pt = extractGesturePoint(evt);
          if (pt && !drawUpdateLoggedRef.current) {
            drawUpdateLoggedRef.current = true;
            console.log('[circle-to-fix] draw update ' + JSON.stringify(pt));
          }
          extendStroke(pt);
        },
        onEnd: () => {
          console.log(
            '[circle-to-fix] draw end ' +
              JSON.stringify({
                points: activeStrokeRef.current?.length ?? 0,
              })
          );
          finishStroke();
        },
        onFinalize: () => finishStroke(),
      },
      canDraw
    );
  }, [canDraw, extendStroke, finishStroke, rnghMod, startStroke]);

  const panResponder = useMemo(() => {
    if (!rn) return null;
    return rn.PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onStartShouldSetPanResponderCapture: () => true,
      onMoveShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponderCapture: () => true,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: (evt: RNPanResponderGestureEvent) => {
        startStroke(extractTouchPoint(evt));
      },
      onPanResponderMove: (evt: RNPanResponderGestureEvent) => {
        extendStroke(extractTouchPoint(evt));
      },
      onPanResponderRelease: finishStroke,
      onPanResponderTerminate: finishStroke,
    });
  }, [extendStroke, finishStroke, rn, startStroke]);

  const handlePillTap = useCallback(() => {
    console.log(
      '[circle-to-fix] pill tap ' +
        JSON.stringify({ armed: armedPillActiveRef.current })
    );
    if (armedPillActiveRef.current) {
      if (pillPositionRef.current) {
        const box = resolveSafeOverlaySize(
          overlaySizeRef.current,
          screenRef.current
        );
        const nextPos = repositionPillForSizeChange(
          pillPositionRef.current,
          { width: PILL_ARMED_SIZE, height: PILL_ARMED_SIZE },
          { width: idlePillWidthRef.current, height: PILL_HEIGHT },
          box,
          bottomOffsetRef.current,
          pillSafeTopRef.current
        );
        pillPositionRef.current = nextPos;
        pillRepositionedForArmedRef.current = false;
        setPillPosition(nextPos);
      }
      clearAll();
      return;
    }
    if (!svgModRef.current) {
      showToast(
        'err',
        'Missing react-native-svg — install react-native-svg to draw feedback circles.'
      );
      return;
    }
    if (pillPositionRef.current) {
      const box = resolveSafeOverlaySize(
        overlaySizeRef.current,
        screenRef.current
      );
      const nextPos = repositionPillForSizeChange(
        pillPositionRef.current,
        { width: idlePillWidthRef.current, height: PILL_HEIGHT },
        { width: PILL_ARMED_SIZE, height: PILL_ARMED_SIZE },
        box,
        bottomOffsetRef.current,
        pillSafeTopRef.current
      );
      pillPositionRef.current = nextPos;
      pillRepositionedForArmedRef.current = true;
      setPillPosition(nextPos);
    }
    setArmed(true);
  }, [clearAll, setArmed, showToast]);

  const handlePillDragUpdate = useCallback((tx: number, ty: number) => {
    const start = pillDragStartRef.current ?? resolvedPillPosRef.current;
    pillDragStartRef.current = start;
    const size = currentPillSizeRef.current;
    const box = resolveSafeOverlaySize(
      overlaySizeRef.current,
      screenRef.current
    );
    const nextPos = clampPillPosition(
      { x: start.x + tx, y: start.y + ty },
      size,
      box,
      bottomOffsetRef.current,
      pillSafeTopRef.current
    );
    setPillPosition(nextPos);
  }, []);

  const handlePillDragStart = useCallback(() => {
    const box = resolveSafeOverlaySize(
      overlaySizeRef.current,
      screenRef.current
    );
    const start = resolvePillDragStartPosition(
      pillPositionRef.current,
      box,
      currentPillSizeRef.current,
      touchTriggerPositionRef.current,
      bottomOffsetRef.current,
      pillSafeTopRef.current
    );
    pillDragStartRef.current = start;
    console.log(
      '[circle-to-fix] pill drag start ' +
        JSON.stringify({
          armed: armedPillActiveRef.current,
          start,
          dragged: pillPositionRef.current !== null,
          layoutBox: box,
          pillSize: currentPillSizeRef.current,
        })
    );
  }, []);

  const handlePillDragFinalize = useCallback(() => {
    if (pillDragStartRef.current) {
      console.log(
        '[circle-to-fix] pill drag end ' +
          JSON.stringify(resolvedPillPosRef.current)
      );
    }
    pillDragStartRef.current = null;
  }, []);

  const pillGesture = useMemo(() => {
    if (!rnghMod) return null;
    return buildNativePillGesture(rnghMod.Gesture, {
      onDragStart: handlePillDragStart,
      onDragUpdate: handlePillDragUpdate,
      onDragFinalize: handlePillDragFinalize,
      onTap: handlePillTap,
    });
  }, [
    handlePillDragFinalize,
    handlePillDragStart,
    handlePillDragUpdate,
    handlePillTap,
    rnghMod,
  ]);

  const pillPanResponder = useMemo(() => {
    if (!rn) return null;
    return rn.PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: () => {
        const box = resolveSafeOverlaySize(
          overlaySizeRef.current,
          screenRef.current
        );
        pillDragStartRef.current = resolvePillDragStartPosition(
          pillPositionRef.current,
          box,
          currentPillSizeRef.current,
          touchTriggerPositionRef.current,
          bottomOffsetRef.current,
          pillSafeTopRef.current
        );
        pillDragMovedRef.current = false;
      },
      onPanResponderMove: (
        _evt: RNPanResponderGestureEvent,
        gestureState: { dx?: number; dy?: number }
      ) => {
        const dx = typeof gestureState?.dx === 'number' ? gestureState.dx : 0;
        const dy = typeof gestureState?.dy === 'number' ? gestureState.dy : 0;
        if (
          !pillDragMovedRef.current &&
          Math.hypot(dx, dy) >= PILL_DRAG_SLOP_PX
        ) {
          pillDragMovedRef.current = true;
        }
        if (pillDragMovedRef.current) {
          handlePillDragUpdate(dx, dy);
        }
      },
      onPanResponderRelease: () => {
        const moved = pillDragMovedRef.current;
        pillDragStartRef.current = null;
        pillDragMovedRef.current = false;
        if (!moved) {
          handlePillTap();
        }
      },
      onPanResponderTerminate: () => {
        pillDragStartRef.current = null;
        pillDragMovedRef.current = false;
      },
    });
  }, [handlePillDragUpdate, handlePillTap, rn]);

  const handleSubmit = useCallback(
    async (mode: FeedbackSubmitMode) => {
      if (!rn || strokesRef.current.length === 0 || savingRef.current) return;
      savingRef.current = true;
      setSaving(true);
      setSubmitMode(mode);
      const resolvedEndpoint =
        endpoint ?? readNativeEnvEndpoint() ?? DEFAULT_NATIVE_FEEDBACK_ENDPOINT;
      const resolvedToken = token ?? readNativeEnvToken();
      const inFlightCapture = pendingCaptureRef.current;
      console.log(
        '[circle-to-fix] save start ' +
          JSON.stringify({
            mode,
            endpoint: resolvedEndpoint,
            strokes: strokesRef.current.length,
            hasToken: Boolean(resolvedToken),
            hasCached: Boolean(cachedCaptureRef.current?.imageDataUrl),
            inFlight: Boolean(inFlightCapture),
          })
      );

      const savedStrokes = strokesRef.current;
      const savedNote = note;
      let clearedAfterCapture = false;

      try {
        if (inFlightCapture) {
          await inFlightCapture;
        }

        let imageDataUrl: string | null =
          cachedCaptureRef.current?.imageDataUrl ?? null;
        let captureError: string | null =
          cachedCaptureRef.current?.captureError ?? null;

        if (imageDataUrl) {
          console.log(
            '[circle-to-fix] save using cached capture ' +
              JSON.stringify({ bytes: imageDataUrl.length })
          );
        } else {
          // Fallback to hide -> capture -> clear when the stroke-time capture
          // was unavailable or failed.
          const viewShot = await loadViewShot();
          if (!viewShot) {
            console.warn('[circle-to-fix] loadViewShot returned null');
            showToast(
              'err',
              'Missing react-native-view-shot — install it and rebuild your dev client to capture screenshots.'
            );
            return;
          }

          if (keyboardHeightRef.current > 0) {
            rn.Keyboard.dismiss();
            await new Promise<void>((resolve) => setTimeout(resolve, 140));
          }

          console.log('[circle-to-fix] save dock hide');
          setCapturing(true);
          await waitForCaptureFrame(rn);

          try {
            imageDataUrl = await viewShot.captureScreen({
              format: 'png',
              result: 'base64',
            });
            captureError = null;
            console.log(
              '[circle-to-fix] save capture done ' +
                JSON.stringify({
                  bytes: imageDataUrl?.length ?? 0,
                  error: null,
                })
            );
          } catch (captureErr) {
            const rawErr =
              captureErr instanceof Error
                ? captureErr.message
                : 'Failed to capture screenshot';
            if (/rnviewshot|native module|cannot be null/i.test(rawErr)) {
              captureError =
                'react-native-view-shot native module unavailable — rebuild your Expo dev client.';
            } else {
              captureError = rawErr;
            }
            console.warn(
              '[circle-to-fix] save capture done ' +
                JSON.stringify({ bytes: 0, error: captureError })
            );
          }
        }

        // Clear strokes, dock, note, armed state, and cached image in ONE
        // atomic synchronous update so input and circle vanish in the same frame.
        console.log('[circle-to-fix] save clearAll');
        clearedAfterCapture = true;
        captureGenRef.current += 1;
        cachedCaptureRef.current = null;
        pendingCaptureRef.current = null;
        dockRevealedRef.current = false;
        strokesRef.current = [];
        activeStrokeRef.current = null;
        setStrokes([]);
        setActiveStroke(null);
        setNote('');
        setArmed(false);
        setDockRevealed(false);
        setCapturing(false);
        rn.Keyboard.dismiss();

        let appState: Record<string, unknown> | null = null;
        if (getAppState) {
          try {
            appState = getAppState();
          } catch (stateErr) {
            appState = {
              _error:
                stateErr instanceof Error
                  ? stateErr.message
                  : 'Failed to read appState',
            };
          }
        }

        const payload = {
          ...buildNativeFeedbackPayload({
            imageDataUrl,
            captureError,
            note: savedNote,
            strokes: savedStrokes,
            screen,
            platform: rn.Platform.OS,
            appState,
          }),
          mode,
        };

        if (onCapture) {
          await onCapture(payload);
          showToast(
            'ok',
            captureError
              ? 'Captured (metadata only — screenshot failed)'
              : 'Captured feedback!'
          );
          return;
        }

        const headers: Record<string, string> = {
          'Content-Type': 'application/json',
        };
        if (resolvedToken) {
          headers['X-Feedback-Token'] = resolvedToken;
        }

        const resp = await fetch(resolvedEndpoint, {
          method: 'POST',
          headers,
          body: JSON.stringify(payload),
        });

        const result = (await resp.json().catch(() => null)) as {
          ok?: boolean;
          error?: string;
          id?: string;
          threadId?: string | null;
          sentToT3?: boolean;
          forwardedToT3?: boolean;
          t3Error?: string;
        } | null;

        console.log(
          '[circle-to-fix] save response ' +
            JSON.stringify({
              mode,
              status: resp.status,
              ok: Boolean(resp.ok && result?.ok),
              id: result?.id ?? null,
              threadId: result?.threadId ?? null,
              hasImage: Boolean(imageDataUrl),
            })
        );

        if (!resp.ok || !result?.ok) {
          const serverMsg =
            typeof result?.error === 'string' && result.error.trim()
              ? result.error.trim()
              : `Server responded ${resp.status}`;
          throw new Error(serverMsg);
        }

        const idLabel = `#${result.id ?? '?'}`;

        if (mode === 'send') {
          if (result.sentToT3) {
            const shortThread = formatShortThreadId(result.threadId);
            const suffix = shortThread ? ` ${shortThread}` : '';
            showToast(
              'ok',
              captureError
                ? `Sent to new thread${suffix} (metadata only)`
                : `Sent to new thread${suffix}`
            );
          } else {
            showToast(
              'err',
              `Saved ${idLabel}, but Send failed: ${result.t3Error || 'T3 unavailable'}`
            );
          }
        } else if (result.forwardedToT3) {
          showToast(
            'ok',
            captureError
              ? `Sent ${idLabel} to T3 Code (metadata only)`
              : `Sent ${idLabel} to T3 Code`
          );
        } else if (result.t3Error) {
          showToast(
            'err',
            `Saved ${idLabel}, but T3 send failed: ${result.t3Error}`
          );
        } else {
          showToast(
            'ok',
            captureError
              ? `Saved ${idLabel} to .feedback/ (metadata only)`
              : `Saved ${idLabel} to .feedback/`
          );
        }
      } catch (err) {
        if (clearedAfterCapture) {
          strokesRef.current = savedStrokes;
          dockRevealedRef.current = true;
          setStrokes(savedStrokes);
          setDockRevealed(true);
          setNote(savedNote);
        }
        const msg = err instanceof Error ? err.message : 'Failed to save';
        const lower = msg.toLowerCase();
        const isNetworkError =
          lower.includes('network') ||
          lower.includes('fetch') ||
          lower.includes('load failed') ||
          lower.includes('connect');
        if (isNetworkError) {
          const isLocalEndpoint =
            /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?\b/i.test(
              resolvedEndpoint
            );
          if (isLocalEndpoint) {
            showToast(
              'err',
              `Cannot reach ${resolvedEndpoint} — on a phone, pass your machine's LAN IP to endpoint and start the server with --host 0.0.0.0`
            );
          } else {
            showToast(
              'err',
              `Cannot reach feedback server at ${resolvedEndpoint} — run: npx circle-to-fix --host 0.0.0.0`
            );
          }
        } else {
          showToast(
            'err',
            `${mode === 'send' ? 'Send' : 'Save'} failed: ${msg}`
          );
        }
      } finally {
        savingRef.current = false;
        setCapturing(false);
        setSaving(false);
        setSubmitMode(null);
      }
    },
    [
      endpoint,
      getAppState,
      note,
      onCapture,
      rn,
      screen,
      setArmed,
      showToast,
      token,
    ]
  );

  const allStrokes = useMemo(
    () => (activeStroke ? [...strokes, activeStroke] : strokes),
    [activeStroke, strokes]
  );

  if (!rn) {
    return null;
  }

  const { View, Text, TextInput, Pressable, StyleSheet } = rn;
  const showTouchTrigger = shouldShowTouchTrigger(
    touchTrigger,
    true,
    isArmed,
    hasStrokes
  );
  const showCornerPill = !saving && !capturing && (showTouchTrigger || armedPillActive);
  const dockBottom = computeNativeDockBottomOffset(
    bottomOffset,
    keyboardHeight,
    rn.Platform.OS
  );

  const pillAnchorStyle = {
    position: 'absolute' as const,
    left: resolvedPillPos.x,
    top: resolvedPillPos.y,
    width: currentPillSize.width,
    height: currentPillSize.height,
  };

  const pillTouchTargetStyle = {
    width: currentPillSize.width,
    height: currentPillSize.height,
  };

  const armedChipVisualStyle = {
    width: PILL_ARMED_SIZE,
    height: PILL_ARMED_SIZE,
    borderRadius: PILL_ARMED_SIZE / 2,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    backgroundColor: PILL_BG_COLOR,
    borderWidth: 2,
    borderColor: '#FF2D55',
    shadowColor: '#000000',
    shadowOpacity: 0.5,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 6 },
  };

  const idlePillVisualStyle = {
    width: idlePillWidth,
    height: PILL_HEIGHT,
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    justifyContent: 'flex-start' as const,
    gap: 7,
    backgroundColor: PILL_BG_COLOR,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.2)',
    borderRadius: 999,
    paddingHorizontal: 12,
    shadowColor: '#000000',
    shadowOpacity: 0.45,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 6 },
  };

  const pillVisualStyle = armedPillActive
    ? armedChipVisualStyle
    : idlePillVisualStyle;

  const AnimatedView = rn.Animated?.View;
  const pillProgressAnim = pillProgressAnimRef.current;
  const useAnimatedPillLayer = Boolean(
    showCornerPill && AnimatedView && pillProgressAnim
  );

  // Stable idle & armed anchor coordinates for the single persistent animated
  // pill layer so tapping arm/disarm never jumps coordinates or remounts
  // Animated.View nodes mid-transition.
  const idleSizeForMorph: NativeSize = {
    width: idlePillWidth,
    height: PILL_HEIGHT,
  };
  const armedSizeForMorph: NativeSize = {
    width: PILL_ARMED_SIZE,
    height: PILL_ARMED_SIZE,
  };
  const anchorIdlePos: NativePoint = armedPillActive
    ? pillPosition
      ? repositionPillForSizeChange(
          resolvedPillPos,
          armedSizeForMorph,
          idleSizeForMorph,
          layoutBox,
          bottomOffset,
          pillSafeTop
        )
      : computeDefaultPillPosition(
          layoutBox,
          idleSizeForMorph,
          touchTriggerPosition,
          bottomOffset,
          pillSafeTop
        )
    : resolvedPillPos;
  const anchorArmedPos: NativePoint = armedPillActive
    ? resolvedPillPos
    : pillPosition
      ? repositionPillForSizeChange(
          resolvedPillPos,
          idleSizeForMorph,
          armedSizeForMorph,
          layoutBox,
          bottomOffset,
          pillSafeTop
        )
      : computeDefaultPillPosition(
          layoutBox,
          armedSizeForMorph,
          touchTriggerPosition,
          bottomOffset,
          pillSafeTop
        );
  if (armedPillActive) {
    lastArmedPosRef.current = anchorArmedPos;
  }

  const centeredCrossIcon = (
    <View
      style={{
        width: 16,
        height: 16,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <View
        style={{
          position: 'absolute',
          width: 14,
          height: 2.25,
          borderRadius: 2,
          backgroundColor: '#FFFFFF',
          transform: [{ rotate: '45deg' }],
        }}
      />
      <View
        style={{
          position: 'absolute',
          width: 14,
          height: 2.25,
          borderRadius: 2,
          backgroundColor: '#FFFFFF',
          transform: [{ rotate: '-45deg' }],
        }}
      />
    </View>
  );

  const pillVisualContent = armedPillActive ? (
    centeredCrossIcon
  ) : (
    <>
      <View
        style={{
          width: PILL_IDLE_RING_SIZE,
          height: PILL_IDLE_RING_SIZE,
          borderRadius: 999,
          borderWidth: 2.25,
          borderColor: '#FF2D55',
        }}
      />
      <Text
        allowFontScaling={false}
        numberOfLines={1}
        style={{
          color: '#FFFFFF',
          fontSize: 14,
          fontWeight: '600',
        }}
      >
        Circle
      </Text>
    </>
  );

  const pillInnerView = showCornerPill ? (
    <View
      collapsable={false}
      pointerEvents="box-only"
      accessible
      accessibilityRole="button"
      accessibilityLabel={
        armedPillActive
          ? 'Cancel circle mode'
          : 'Circle an element to give feedback'
      }
      {...(rnghMod && pillGesture
        ? {}
        : pillPanResponder
          ? pillPanResponder.panHandlers
          : {})}
      style={pillTouchTargetStyle}
    >
      {useAnimatedPillLayer ? null : (
        <View style={pillVisualStyle}>{pillVisualContent}</View>
      )}
    </View>
  ) : null;

  const pillVisualLayer = (() => {
    if (!useAnimatedPillLayer || !AnimatedView || !pillProgressAnim) {
      return null;
    }
    const originX = computePillMorphOriginOffset(anchorIdlePos, anchorArmedPos);
    const originY = Math.max(
      -64,
      Math.min(64, Math.round(anchorIdlePos.y - anchorArmedPos.y))
    );
    const ringStartScale = PILL_IDLE_RING_SIZE / PILL_ARMED_SIZE;

    const idleShellStyle = {
      position: 'absolute' as const,
      left: anchorIdlePos.x,
      top: anchorIdlePos.y,
      zIndex: 1,
      ...idlePillVisualStyle,
      opacity: pillProgressAnim.interpolate({
        inputRange: [0, 0.6, 1],
        outputRange: [1, 0, 0],
        extrapolate: 'clamp',
      }),
    };

    const growingWrapperStyle = {
      position: 'absolute' as const,
      left: anchorArmedPos.x,
      top: anchorArmedPos.y,
      zIndex: 2,
      width: PILL_ARMED_SIZE,
      height: PILL_ARMED_SIZE,
      transform: [
        {
          translateX: pillProgressAnim.interpolate({
            inputRange: [0, 1],
            outputRange: [originX, 0],
            extrapolate: 'clamp',
          }),
        },
        {
          translateY: pillProgressAnim.interpolate({
            inputRange: [0, 1],
            outputRange: [originY, 0],
            extrapolate: 'clamp',
          }),
        },
        {
          scale: pillProgressAnim.interpolate({
            inputRange: [0, 1],
            outputRange: [ringStartScale, 1],
            extrapolate: 'clamp',
          }),
        },
      ],
    };

    const xGlyphStyle = {
      alignItems: 'center' as const,
      justifyContent: 'center' as const,
      opacity: pillProgressAnim.interpolate({
        inputRange: [0, 0.35, 1],
        outputRange: [0, 0, 1],
        extrapolate: 'clamp',
      }),
      transform: [
        {
          scale: pillProgressAnim.interpolate({
            inputRange: [0, 0.35, 1],
            outputRange: [0.7, 0.7, 1],
            extrapolate: 'clamp',
          }),
        },
      ],
    };

    return (
      <View pointerEvents="none" style={StyleSheet.absoluteFillObject}>
        <AnimatedView style={idleShellStyle}>
          <View
            style={{
              width: PILL_IDLE_RING_SIZE,
              height: PILL_IDLE_RING_SIZE,
            }}
          />
          <Text
            allowFontScaling={false}
            numberOfLines={1}
            style={{
              color: '#FFFFFF',
              fontSize: 14,
              fontWeight: '600',
            }}
          >
            Circle
          </Text>
        </AnimatedView>
        <AnimatedView style={growingWrapperStyle}>
          {/* Plain non-animated View guarantees solid PILL_BG_COLOR + 2px red
              border at rest on Android Fabric without animated-node bg quirks. */}
          <View style={armedChipVisualStyle}>
            <AnimatedView style={xGlyphStyle}>{centeredCrossIcon}</AnimatedView>
          </View>
        </AnimatedView>
      </View>
    );
  })();

  const dockBottomAnim = dockBottomAnimRef.current;
  const dockMorphAnim = dockMorphAnimRef.current;
  const canAnimateDock = Boolean(
    AnimatedView && dockBottomAnim && dockMorphAnim
  );
  const DockOuterContainer =
    canAnimateDock && AnimatedView ? AnimatedView : View;
  const DockCardContainer =
    canAnimateDock && AnimatedView ? AnimatedView : View;
  const morphStart = dockMorphStartRef.current;

  const dockOuterStyle = {
    position: 'absolute' as const,
    left: 16,
    right: 16,
    ...(dockAtTop
      ? { top: 48 }
      : canAnimateDock && dockBottomAnim
        ? { bottom: dockBottomAnim }
        : { bottom: dockBottom }),
    // Hide the dock for the single recapture frame (e.g. 2nd circle or Undo)
    // without unmounting TextInput so the keyboard never bounces.
    ...(capturing ? { opacity: 0 } : {}),
  };

  const dockCardStyle = {
    backgroundColor: 'rgba(14, 14, 18, 0.96)',
    borderWidth: 1.5,
    borderColor: '#FF2D55',
    borderRadius: 18,
    paddingHorizontal: 14,
    paddingTop: 12,
    paddingBottom: 10,
    gap: 8,
    shadowColor: '#000000',
    shadowOpacity: 0.65,
    shadowRadius: 20,
    shadowOffset: { width: 0, height: 10 },
    elevation: 14,
    ...(canAnimateDock && dockMorphAnim
      ? {
          opacity: dockMorphAnim.interpolate({
            inputRange: [0, 0.2, 1],
            outputRange: [0.35, 1, 1],
            extrapolate: 'clamp',
          }),
          transform: [
            {
              translateX: dockMorphAnim.interpolate({
                inputRange: [0, 1],
                outputRange: [morphStart.translateX, 0],
                extrapolate: 'clamp',
              }),
            },
            {
              translateY: dockMorphAnim.interpolate({
                inputRange: [0, 1],
                outputRange: [morphStart.translateY, 0],
                extrapolate: 'clamp',
              }),
            },
            {
              scaleX: dockMorphAnim.interpolate({
                inputRange: [0, 1],
                outputRange: [morphStart.scaleX, 1],
                extrapolate: 'clamp',
              }),
            },
            {
              scaleY: dockMorphAnim.interpolate({
                inputRange: [0, 1],
                outputRange: [morphStart.scaleY, 1],
                extrapolate: 'clamp',
              }),
            },
          ],
        }
      : {}),
  };

  const showSendButton = canSend && !onCapture;

  // Fixed, steady toast bottom offset cleanly above the bottom pill row so the
  // toast never rides up/down with the keyboard or snaps when the dock closes.
  const toastBottom =
    Math.max(0, Math.round(bottomOffset)) +
    PILL_DEFAULT_BOTTOM +
    PILL_HEIGHT +
    14;
  const toastOpacityAnim = toastOpacityAnimRef.current;
  const ToastContainer =
    AnimatedView && toastOpacityAnim ? AnimatedView : View;

  return (
    <View
      pointerEvents="box-none"
      onLayout={(e: {
        nativeEvent?: { layout?: { width?: number; height?: number } };
      }) => {
        const l = e?.nativeEvent?.layout;
        if (
          l &&
          typeof l.width === 'number' &&
          typeof l.height === 'number' &&
          l.width > 0 &&
          l.height > 0
        ) {
          const safe = resolveSafeOverlaySize(
            { width: l.width, height: l.height },
            screenRef.current
          );
          setOverlaySize((prev) =>
            prev.width === safe.width && prev.height === safe.height
              ? prev
              : safe
          );
        }
      }}
      style={[
        StyleSheet.absoluteFillObject,
        {
          position: 'absolute',
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          zIndex,
          elevation: Math.min(Math.max(0, zIndex), 24),
          backgroundColor: 'transparent',
        },
      ]}
    >
      {/* Full-screen touch capture layer while circle mode is active.
          Sized strictly from window Dimensions (never from overlaySize onLayout)
          inside an explicit position:'absolute' wrapper so it can never inflate
          the overlay root or trigger a layout feedback loop. */}
      {canDraw && (
        <NativeDrawLayer
          rn={rn}
          rnghMod={rnghMod}
          drawPanGesture={drawPanGesture}
          panResponder={panResponder}
          windowBox={windowBox}
        />
      )}

      {/* Red freehand annotation strokes — kept visible during screenshot capture.
          Capped strictly to window Dimensions so SvgView never allocates an
          oversized native bitmap. */}
      {allStrokes.length > 0 && svgMod && (
        <View
          pointerEvents="none"
          style={{
            position: 'absolute',
            top: 0,
            left: 0,
            width: windowBox.width,
            height: windowBox.height,
            overflow: 'hidden',
          }}
        >
          <svgMod.Svg
            width={windowBox.width}
            height={windowBox.height}
            style={{
              position: 'absolute',
              top: 0,
              left: 0,
              width: windowBox.width,
              height: windowBox.height,
            }}
          >
            {allStrokes.map((stroke, idx) => {
              const d = strokeToSvgPath(stroke);
              if (!d) return null;
              return (
                <React.Fragment key={idx}>
                  <svgMod.Path
                    d={d}
                    fill="none"
                    stroke="rgba(0, 0, 0, 0.55)"
                    strokeWidth={7}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                  <svgMod.Path
                    d={d}
                    fill="none"
                    stroke="#FF2D55"
                    strokeWidth={3.5}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </React.Fragment>
              );
            })}
          </svgMod.Svg>
        </View>
      )}

      {/* Persistent non-interactive pill visual layer so idle <-> armed morph
          runs on already-attached native Animated nodes with zero mount flicker
          and zero Android clipping outside the 44pt touch target. */}
      {pillVisualLayer}

      {/* Draggable floating Circle pill / compact ✕ Cancel chip (hidden during capture).
          Outer View owns position:'absolute' and onLayout so RNGH v3's host
          GestureDetector wraps an in-flow sized View and matches its hit rect. */}
      {pillInnerView && (
        <View
          collapsable={false}
          pointerEvents={activeStroke ? 'none' : 'auto'}
          onLayout={(e: {
            nativeEvent?: {
              layout?: { x?: number; y?: number; width?: number; height?: number };
            };
          }) => {
            const layout = e?.nativeEvent?.layout;
            if (
              layout &&
              typeof layout.x === 'number' &&
              typeof layout.y === 'number'
            ) {
              pillLayoutRef.current = {
                x: layout.x,
                y: layout.y,
                width: typeof layout.width === 'number' ? layout.width : 0,
                height: typeof layout.height === 'number' ? layout.height : 0,
              };
            }
            if (!armedPillActive) {
              const w = layout?.width;
              if (typeof w === 'number' && Number.isFinite(w) && w > 0) {
                const rounded = Math.round(w);
                if (Math.abs(rounded - idlePillWidthRef.current) >= 1) {
                  idlePillWidthRef.current = rounded;
                  setIdlePillWidth(rounded);
                }
              }
            }
          }}
          style={pillAnchorStyle}
        >
          {rnghMod && pillGesture ? (
            <rnghMod.GestureDetector gesture={pillGesture}>
              {pillInnerView}
            </rnghMod.GestureDetector>
          ) : (
            pillInnerView
          )}
        </View>
      )}

      {/* Floating note dock once at least one circle is drawn & captured */}
      {dockMounted && (
        <DockOuterContainer
          pointerEvents={capturing ? 'none' : 'box-none'}
          style={dockOuterStyle}
        >
          <DockCardContainer style={dockCardStyle}>
            <TextInput
              ref={noteInputRef}
              value={note}
              onChangeText={setNote}
              placeholder="What should change?"
              placeholderTextColor="rgba(255, 255, 255, 0.45)"
              multiline
              editable={!saving}
              style={{
                backgroundColor: 'transparent',
                color: '#FFFFFF',
                borderWidth: 0,
                paddingHorizontal: 2,
                paddingVertical: 4,
                fontSize: 16,
                lineHeight: 22,
                minHeight: 38,
                maxHeight: 140,
                textAlignVertical: 'top',
              }}
            />
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 8,
              }}
            >
              <Pressable
                onPress={() => {
                  if (strokesRef.current.length <= 1) {
                    clearAll();
                  } else {
                    const nextStrokes = strokesRef.current.slice(0, -1);
                    strokesRef.current = nextStrokes;
                    setStrokes(nextStrokes);
                    void triggerStrokeCapture('undo');
                  }
                }}
                disabled={saving}
                accessibilityRole="button"
                accessibilityLabel="Undo last stroke"
                style={{
                  minHeight: 38,
                  paddingHorizontal: 10,
                  borderRadius: 10,
                  backgroundColor: 'transparent',
                  alignItems: 'center',
                  justifyContent: 'center',
                  opacity: saving ? 0.45 : 0.8,
                }}
              >
                <Text
                  style={{
                    color: 'rgba(244, 244, 245, 0.78)',
                    fontSize: 13.5,
                    fontWeight: '600',
                  }}
                >
                  Undo
                </Text>
              </Pressable>
              <View
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'flex-end',
                  gap: 8,
                }}
              >
                <Pressable
                  onPress={clearAll}
                  disabled={saving}
                  accessibilityRole="button"
                  accessibilityLabel="Cancel feedback"
                  style={{
                    minHeight: 40,
                    paddingHorizontal: 12,
                    borderRadius: 10,
                    backgroundColor: 'rgba(255, 255, 255, 0.08)',
                    alignItems: 'center',
                    justifyContent: 'center',
                    opacity: saving ? 0.5 : 1,
                  }}
                >
                  <Text
                    style={{
                      color: '#F4F4F5',
                      fontSize: 14,
                      fontWeight: '600',
                    }}
                  >
                    Cancel
                  </Text>
                </Pressable>
                <Pressable
                  onPress={() => void handleSubmit('save')}
                  disabled={saving}
                  accessibilityRole="button"
                  accessibilityLabel="Save feedback"
                  style={{
                    minHeight: 40,
                    paddingHorizontal: showSendButton ? 14 : 18,
                    borderRadius: 10,
                    backgroundColor: showSendButton
                      ? 'rgba(255, 255, 255, 0.14)'
                      : '#FF2D55',
                    alignItems: 'center',
                    justifyContent: 'center',
                    opacity: saving ? 0.7 : 1,
                  }}
                >
                  <Text
                    style={{
                      color: '#FFFFFF',
                      fontSize: 14,
                      fontWeight: showSendButton ? '600' : '700',
                    }}
                  >
                    {saving && submitMode === 'save' ? 'Saving…' : 'Save'}
                  </Text>
                </Pressable>
                {showSendButton && (
                  <Pressable
                    onPress={() => void handleSubmit('send')}
                    disabled={saving}
                    accessibilityRole="button"
                    accessibilityLabel="Send feedback to new T3 thread"
                    style={{
                      minHeight: 40,
                      paddingHorizontal: 16,
                      borderRadius: 10,
                      backgroundColor: '#FF2D55',
                      alignItems: 'center',
                      justifyContent: 'center',
                      opacity: saving ? 0.7 : 1,
                    }}
                  >
                    <Text
                      style={{
                        color: '#FFFFFF',
                        fontSize: 14,
                        fontWeight: '700',
                      }}
                    >
                      {saving && submitMode === 'send' ? 'Sending…' : 'Send'}
                    </Text>
                  </Pressable>
                )}
              </View>
            </View>
          </DockCardContainer>
        </DockOuterContainer>
      )}

      {/* Confirmation / error toast (hidden during capture) */}
      {toast && !capturing && (
        <ToastContainer
          pointerEvents="none"
          style={{
            position: 'absolute',
            left: 16,
            right: 16,
            bottom: toastBottom,
            alignItems: 'center',
            ...(AnimatedView && toastOpacityAnim
              ? { opacity: toastOpacityAnim }
              : {}),
          }}
        >
          <View
            style={{
              backgroundColor:
                toast.kind === 'ok'
                  ? 'rgba(16, 185, 129, 0.95)'
                  : 'rgba(220, 38, 38, 0.95)',
              borderRadius: 999,
              paddingHorizontal: 16,
              paddingVertical: 10,
              shadowColor: '#000000',
              shadowOpacity: 0.45,
              shadowRadius: 12,
              shadowOffset: { width: 0, height: 6 },
              elevation: 12,
            }}
          >
            <Text
              style={{
                color: '#FFFFFF',
                fontSize: 13.5,
                fontWeight: '600',
                textAlign: 'center',
              }}
            >
              {toast.text}
            </Text>
          </View>
        </ToastContainer>
      )}
    </View>
  );
}

export function WebFeedbackOverlay(props: WebFeedbackOverlayProps = {}) {
  const enabled = props.enabled ?? isDevEnvironment();
  if (!enabled) {
    return null;
  }
  return <NativeFeedbackOverlayInner {...props} />;
}
