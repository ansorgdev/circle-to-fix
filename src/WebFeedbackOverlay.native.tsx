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
  NATIVE_DOCK_REVEAL_FALLBACK_MS,
  NATIVE_DOCK_REVEAL_SLIDE_PX,
  NativePoint,
  NativeScreenMetrics,
  NativeSize,
  NativeStroke,
  PILL_ARMED_SIZE,
  PILL_ARM_ANIM_DURATION_MS,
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
  computeNativeDockBottomOffset,
  computeNativeDockLift,
  computePillMorphOriginOffset,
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

interface PillTransitionState {
  direction: 'arm' | 'disarm';
  idlePos: NativePoint;
  armedPos: NativePoint;
  idleWidth: number;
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
let rnghLoadPromise: Promise<ResolvedGestureHandlerModule | null> | null = null;
let svgLoadPromise: Promise<ResolvedSvgModule | null> | null = null;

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
  try {
    // @ts-expect-error -- optional peer dependency resolved lazily when Save is pressed
    const mod: unknown = await import('react-native-view-shot');
    return resolveViewShotModule(mod);
  } catch {
    // react-native-view-shot not installed
  }
  return null;
}

function waitForCaptureFrame(rn: ReactNativeModule): Promise<void> {
  return new Promise<void>((resolve) => {
    let finished = false;
    const done = () => {
      if (finished) return;
      finished = true;
      resolve();
    };
    const schedulePaintDelay = () => {
      if (typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(() => {
          setTimeout(done, 40);
        });
      } else {
        setTimeout(done, 50);
      }
    };
    if (typeof rn.InteractionManager?.runAfterInteractions === 'function') {
      rn.InteractionManager.runAfterInteractions(schedulePaintDelay);
      // Bounded fallback in case an ongoing animation never settles interactions
      setTimeout(done, 150);
    } else {
      schedulePaintDelay();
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
  const [capturing, setCapturing] = useState(false);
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
  const [pillTransition, setPillTransition] =
    useState<PillTransitionState | null>(null);

  const isControlledActive = active !== undefined;
  const isArmed = isControlledActive ? Boolean(active) : uncontrolledArmed;
  const hasStrokes = strokes.length > 0;
  const canDraw = (isArmed || hasStrokes) && !saving && !capturing;
  const armedPillActive = isArmed && !hasStrokes;
  const dockVisible = hasStrokes && !capturing;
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
  const prevResolvedPillPosRef = useRef<NativePoint>(resolvedPillPos);
  const reduceMotionRef = useRef<boolean>(false);
  const pillMorphAnimRef = useRef<RNAnimatedValue | null>(null);
  const pillMorphRunningRef = useRef<RNCompositeAnimation | null>(null);
  const pillTransitionTokenRef = useRef<number>(0);
  const dockVisibleRef = useRef<boolean>(dockVisible);
  const dockAtTopRef = useRef<boolean>(dockAtTop);
  const dockTranslateYAnimRef = useRef<RNAnimatedValue | null>(null);
  const dockOpacityAnimRef = useRef<RNAnimatedValue | null>(null);
  const dockAnimRef = useRef<RNCompositeAnimation | null>(null);
  const dockRevealTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dockRevealedRef = useRef<boolean>(false);
  const dockTargetLiftRef = useRef<number>(0);

  if (rn?.Animated && !pillMorphAnimRef.current) {
    pillMorphAnimRef.current = new rn.Animated.Value(1);
  }
  if (rn?.Animated && !dockTranslateYAnimRef.current) {
    dockTranslateYAnimRef.current = new rn.Animated.Value(0);
    dockOpacityAnimRef.current = new rn.Animated.Value(0);
  }

  strokesRef.current = strokes;
  activeStrokeRef.current = activeStroke;
  isArmedRef.current = isArmed;
  armedPillActiveRef.current = armedPillActive;
  dockVisibleRef.current = dockVisible;
  dockAtTopRef.current = dockAtTop;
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

    const prevPos = prevResolvedPillPosRef.current;
    let nextPos = resolvedPillPosRef.current;

    if (pillPositionRef.current) {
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
      nextPos = repositionPillForSizeChange(
        pillPositionRef.current,
        fromSize,
        toSize,
        box,
        bottomOffsetRef.current,
        pillSafeTopRef.current
      );
      setPillPosition(nextPos);
    }

    const anim = pillMorphAnimRef.current;
    pillMorphRunningRef.current?.stop();
    pillMorphRunningRef.current = null;
    pillTransitionTokenRef.current += 1;
    const token = pillTransitionTokenRef.current;

    // When leaving armed mode because the user drew a stroke, hide directly
    // instead of playing the armed -> idle reverse morph.
    if (
      !anim ||
      !rn?.Animated ||
      reduceMotionRef.current ||
      (!armedPillActive && strokesRef.current.length > 0)
    ) {
      anim?.setValue(1);
      setPillTransition(null);
      return;
    }

    const easing =
      typeof rn.Easing?.bezier === 'function'
        ? rn.Easing.bezier(0.22, 1, 0.36, 1)
        : undefined;

    const transition: PillTransitionState = armedPillActive
      ? {
          direction: 'arm',
          idlePos: prevPos,
          armedPos: nextPos,
          idleWidth: idlePillWidthRef.current,
        }
      : {
          direction: 'disarm',
          idlePos: nextPos,
          armedPos: prevPos,
          idleWidth: idlePillWidthRef.current,
        };

    anim.setValue(0);
    setPillTransition(transition);

    const composite = rn.Animated.timing(anim, {
      toValue: 1,
      duration: armedPillActive
        ? PILL_ARM_ANIM_DURATION_MS
        : PILL_DISARM_ANIM_DURATION_MS,
      ...(easing ? { easing } : {}),
      useNativeDriver: true,
    });
    pillMorphRunningRef.current = composite;
    composite.start((result) => {
      if (result?.finished && pillTransitionTokenRef.current === token) {
        pillMorphRunningRef.current = null;
        setPillTransition(null);
      }
    });
  }, [armedPillActive, rn]);

  useEffect(() => {
    prevResolvedPillPosRef.current = resolvedPillPos;
  }, [resolvedPillPos]);

  useEffect(() => {
    return () => {
      pillMorphRunningRef.current?.stop();
      dockAnimRef.current?.stop();
      if (dockRevealTimerRef.current) {
        clearTimeout(dockRevealTimerRef.current);
        dockRevealTimerRef.current = null;
      }
    };
  }, []);

  const animateDockToKeyboard = useCallback(
    (nextKeyboardHeight: number, eventDurationMs?: number) => {
      const translateYAnim = dockTranslateYAnimRef.current;
      const opacityAnim = dockOpacityAnimRef.current;
      if (!dockVisibleRef.current || !rn?.Animated || !translateYAnim || !opacityAnim) {
        return;
      }

      const easing =
        typeof rn.Easing?.bezier === 'function'
          ? rn.Easing.bezier(0.22, 1, 0.36, 1)
          : undefined;
      const duration = resolveDockAnimationDuration(
        eventDurationMs,
        reduceMotionRef.current
      );

      if (dockAtTopRef.current) {
        if (dockRevealTimerRef.current) {
          clearTimeout(dockRevealTimerRef.current);
          dockRevealTimerRef.current = null;
        }
        dockAnimRef.current?.stop();
        dockAnimRef.current = null;
        dockTargetLiftRef.current = 0;
        translateYAnim.setValue(0);
        if (!dockRevealedRef.current) {
          dockRevealedRef.current = true;
          if (duration === 0) {
            opacityAnim.setValue(1);
          } else {
            opacityAnim.setValue(0);
            const anim = rn.Animated.timing(opacityAnim, {
              toValue: 1,
              duration: Math.min(duration, 180),
              ...(easing ? { easing } : {}),
              useNativeDriver: true,
            });
            dockAnimRef.current = anim;
            anim.start();
          }
        }
        return;
      }

      const { lift, translateY } = computeNativeDockLift(
        bottomOffsetRef.current,
        nextKeyboardHeight,
        rn.Platform.OS
      );

      if (!dockRevealedRef.current) {
        if (dockRevealTimerRef.current) {
          clearTimeout(dockRevealTimerRef.current);
          dockRevealTimerRef.current = null;
        }
        dockRevealedRef.current = true;
        dockTargetLiftRef.current = lift;
        dockAnimRef.current?.stop();
        dockAnimRef.current = null;

        if (duration === 0) {
          translateYAnim.setValue(translateY);
          opacityAnim.setValue(1);
          return;
        }

        translateYAnim.setValue(translateY + NATIVE_DOCK_REVEAL_SLIDE_PX);
        opacityAnim.setValue(0);
        const composite = rn.Animated.parallel([
          rn.Animated.timing(translateYAnim, {
            toValue: translateY,
            duration,
            ...(easing ? { easing } : {}),
            useNativeDriver: true,
          }),
          rn.Animated.timing(opacityAnim, {
            toValue: 1,
            duration: Math.min(duration, 200),
            ...(easing ? { easing } : {}),
            useNativeDriver: true,
          }),
        ]);
        dockAnimRef.current = composite;
        composite.start();
        return;
      }

      if (!shouldUpdateDockLift(dockTargetLiftRef.current, lift)) {
        return;
      }

      dockTargetLiftRef.current = lift;
      dockAnimRef.current?.stop();
      dockAnimRef.current = null;

      if (duration === 0) {
        translateYAnim.setValue(translateY);
        opacityAnim.setValue(1);
        return;
      }

      const anim = rn.Animated.timing(translateYAnim, {
        toValue: translateY,
        duration,
        ...(easing ? { easing } : {}),
        useNativeDriver: true,
      });
      dockAnimRef.current = anim;
      anim.start();
    },
    [rn]
  );

  useEffect(() => {
    const translateYAnim = dockTranslateYAnimRef.current;
    const opacityAnim = dockOpacityAnimRef.current;
    if (!rn?.Animated || !translateYAnim || !opacityAnim) return;

    if (!dockVisible) {
      if (dockRevealTimerRef.current) {
        clearTimeout(dockRevealTimerRef.current);
        dockRevealTimerRef.current = null;
      }
      dockAnimRef.current?.stop();
      dockAnimRef.current = null;
      dockRevealedRef.current = false;
      dockTargetLiftRef.current = 0;
      translateYAnim.setValue(0);
      opacityAnim.setValue(0);
      return;
    }

    if (dockAtTop || keyboardHeightRef.current > 0 || reduceMotionRef.current) {
      animateDockToKeyboard(keyboardHeightRef.current);
      return;
    }

    // Hold dock invisible briefly while autoFocus summons the soft keyboard so
    // it glides directly into its lifted position instead of flashing at the
    // bottom and jumping up. Fall back cleanly if no keyboard opens.
    if (!dockRevealedRef.current && !dockRevealTimerRef.current) {
      translateYAnim.setValue(0);
      opacityAnim.setValue(0);
      dockRevealTimerRef.current = setTimeout(() => {
        dockRevealTimerRef.current = null;
        if (dockVisibleRef.current && !dockRevealedRef.current) {
          animateDockToKeyboard(keyboardHeightRef.current);
        }
      }, NATIVE_DOCK_REVEAL_FALLBACK_MS);
    }
  }, [animateDockToKeyboard, bottomOffset, dockAtTop, dockVisible, rn]);

  const setArmed = useCallback(
    (next: boolean) => {
      if (next === isArmedRef.current) return;
      if (!isControlledActive) {
        setUncontrolledArmed(next);
      }
      onActiveChange?.(next);
    },
    [isControlledActive, onActiveChange]
  );

  const showToast = useCallback((kind: 'ok' | 'err', text: string) => {
    setToast({ kind, text });
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToast(null), 4500);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (!rn) return;
    const sub = rn.Dimensions.addEventListener('change', ({ window: win }) => {
      setScreen({
        width: win.width,
        height: win.height,
        scale: win.scale || 1,
      });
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
      keyboardHeightRef.current = nextHeight;
      setKeyboardHeight((prev) =>
        Math.abs(prev - nextHeight) >= 1 ? nextHeight : prev
      );
      animateDockToKeyboard(nextHeight, e?.duration);
      if (nextHeight > 0) {
        console.log(
          '[circle-to-fix] keyboard show ' +
            JSON.stringify({
              platform: rn.Platform.OS,
              keyboardHeight: nextHeight,
              dockBottom: computeNativeDockBottomOffset(
                bottomOffsetRef.current,
                nextHeight,
                rn.Platform.OS
              ),
            })
        );
      }
    });
    const hideSub = rn.Keyboard.addListener(hideEvent, (e) => {
      keyboardHeightRef.current = 0;
      setKeyboardHeight((prev) => (prev === 0 ? prev : 0));
      animateDockToKeyboard(0, e?.duration);
    });
    return () => {
      showSub?.remove?.();
      hideSub?.remove?.();
    };
  }, [animateDockToKeyboard, rn]);

  const clearAll = useCallback(() => {
    setStrokes([]);
    setActiveStroke(null);
    setNote('');
    setArmed(false);
    rn?.Keyboard.dismiss();
  }, [rn, setArmed]);

  const startStroke = useCallback((pt: NativePoint | null) => {
    if (!pt) return;
    const next: NativeStroke = [pt];
    activeStrokeRef.current = next;
    setActiveStroke(next);
  }, []);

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
    }
  }, []);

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
    if (pillMorphRunningRef.current) {
      pillMorphRunningRef.current.stop();
      pillMorphRunningRef.current = null;
    }
    pillTransitionTokenRef.current += 1;
    setPillTransition(null);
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

  const handleSave = useCallback(async () => {
    if (!rn || strokesRef.current.length === 0 || saving) return;
    setSaving(true);
    const resolvedEndpoint =
      endpoint ?? readNativeEnvEndpoint() ?? DEFAULT_NATIVE_FEEDBACK_ENDPOINT;
    const resolvedToken = token ?? readNativeEnvToken();
    console.log(
      '[circle-to-fix] save start ' +
        JSON.stringify({
          endpoint: resolvedEndpoint,
          strokes: strokesRef.current.length,
          hasToken: Boolean(resolvedToken),
        })
    );

    try {
      // Dismiss keyboard before screenshot so it doesn't cover the app
      if (keyboardHeightRef.current > 0) {
        rn.Keyboard.dismiss();
        await new Promise<void>((resolve) => setTimeout(resolve, 140));
      }

      // Lazily load react-native-view-shot inside the capture path
      const viewShot = await loadViewShot();
      if (!viewShot) {
        console.warn('[circle-to-fix] loadViewShot returned null');
        showToast(
          'err',
          'Missing react-native-view-shot — install it and rebuild your dev client to capture screenshots.'
        );
        return;
      }

      // Hide overlay chrome (pill/dock/toast) while keeping red SVG strokes visible
      setCapturing(true);
      await waitForCaptureFrame(rn);

      let imageDataUrl: string | null = null;
      let captureError: string | null = null;
      try {
        imageDataUrl = await viewShot.captureScreen({
          format: 'png',
          result: 'base64',
        });
        console.log(
          '[circle-to-fix] view-shot capture ok ' +
            JSON.stringify({ bytes: imageDataUrl?.length ?? 0 })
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
          '[circle-to-fix] Native screenshot capture failed, saving metadata only:',
          captureError
        );
      } finally {
        setCapturing(false);
      }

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

      const payload = buildNativeFeedbackPayload({
        imageDataUrl,
        captureError,
        note,
        strokes: strokesRef.current,
        screen,
        platform: rn.Platform.OS,
        appState,
      });

      if (onCapture) {
        await onCapture(payload);
        clearAll();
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
        forwardedToT3?: boolean;
        t3Error?: string;
      } | null;

      console.log(
        '[circle-to-fix] save response ' +
          JSON.stringify({
            status: resp.status,
            ok: Boolean(resp.ok && result?.ok),
            id: result?.id ?? null,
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
      clearAll();

      if (result.forwardedToT3) {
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
        showToast('err', `Save failed: ${msg}`);
      }
    } finally {
      setCapturing(false);
      setSaving(false);
    }
  }, [
    clearAll,
    endpoint,
    getAppState,
    note,
    onCapture,
    rn,
    saving,
    screen,
    showToast,
    token,
  ]);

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
  const baseDockBottom = computeNativeDockBottomOffset(
    bottomOffset,
    0,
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
    backgroundColor: 'rgba(14, 14, 18, 0.94)',
    borderWidth: 2,
    borderColor: '#FF2D55',
    shadowColor: '#000000',
    shadowOpacity: 0.5,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 6 },
    elevation: 12,
  };

  const idlePillVisualStyle = {
    width: idlePillWidth,
    height: PILL_HEIGHT,
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    gap: 7,
    backgroundColor: 'rgba(14, 14, 18, 0.92)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.2)',
    borderRadius: 999,
    paddingHorizontal: 12,
    shadowColor: '#000000',
    shadowOpacity: 0.45,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 6 },
    elevation: 10,
  };

  const pillVisualStyle = armedPillActive
    ? armedChipVisualStyle
    : idlePillVisualStyle;

  const AnimatedView = rn.Animated?.View;
  const morphAnim = pillMorphAnimRef.current;
  const isPillTransitioning = Boolean(
    showCornerPill && pillTransition && AnimatedView && morphAnim
  );

  const pillVisualContent = armedPillActive ? (
    <Text
      allowFontScaling={false}
      style={{
        color: '#FFFFFF',
        fontSize: 18,
        fontWeight: '700',
        lineHeight: 20,
      }}
    >
      ✕
    </Text>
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
      <View
        style={
          isPillTransitioning
            ? [pillVisualStyle, { opacity: 0 }]
            : pillVisualStyle
        }
      >
        {pillVisualContent}
      </View>
    </View>
  ) : null;

  const pillTransitionLayer = (() => {
    if (!isPillTransitioning || !pillTransition || !AnimatedView || !morphAnim) {
      return null;
    }
    const isArm = pillTransition.direction === 'arm';
    const originX = computePillMorphOriginOffset(
      pillTransition.idlePos,
      pillTransition.armedPos
    );
    const originY = Math.max(
      -64,
      Math.min(
        64,
        Math.round(pillTransition.idlePos.y - pillTransition.armedPos.y)
      )
    );
    const ringStartScale = PILL_IDLE_RING_SIZE / PILL_ARMED_SIZE;

    const idleShellStyle = {
      position: 'absolute' as const,
      left: pillTransition.idlePos.x,
      top: pillTransition.idlePos.y,
      ...idlePillVisualStyle,
      width: pillTransition.idleWidth,
      opacity: isArm
        ? morphAnim.interpolate({
            inputRange: [0, 0.55, 1],
            outputRange: [1, 0, 0],
          })
        : morphAnim.interpolate({
            inputRange: [0, 0.35, 1],
            outputRange: [0, 0.5, 1],
          }),
      transform: [
        {
          scale: isArm
            ? morphAnim.interpolate({
                inputRange: [0, 0.55, 1],
                outputRange: [1, 0.92, 0.92],
              })
            : morphAnim.interpolate({
                inputRange: [0, 1],
                outputRange: [0.94, 1],
              }),
        },
      ],
    };

    const growingCircleStyle = {
      position: 'absolute' as const,
      left: pillTransition.armedPos.x,
      top: pillTransition.armedPos.y,
      ...armedChipVisualStyle,
      transform: [
        {
          translateX: morphAnim.interpolate({
            inputRange: [0, 1],
            outputRange: isArm ? [originX, 0] : [0, originX],
          }),
        },
        {
          translateY: morphAnim.interpolate({
            inputRange: [0, 1],
            outputRange: isArm ? [originY, 0] : [0, originY],
          }),
        },
        {
          scale: morphAnim.interpolate({
            inputRange: [0, 1],
            outputRange: isArm ? [ringStartScale, 1] : [1, ringStartScale],
          }),
        },
      ],
    };

    const xGlyphStyle = {
      opacity: isArm
        ? morphAnim.interpolate({
            inputRange: [0, 0.25, 1],
            outputRange: [0, 0, 1],
          })
        : morphAnim.interpolate({
            inputRange: [0, 0.45, 1],
            outputRange: [1, 0, 0],
          }),
      transform: [
        {
          scale: isArm
            ? morphAnim.interpolate({
                inputRange: [0, 0.25, 1],
                outputRange: [0.7, 0.7, 1],
              })
            : morphAnim.interpolate({
                inputRange: [0, 0.45, 1],
                outputRange: [1, 0.7, 0.7],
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
        <AnimatedView style={growingCircleStyle}>
          <AnimatedView style={xGlyphStyle}>
            <Text
              allowFontScaling={false}
              style={{
                color: '#FFFFFF',
                fontSize: 18,
                fontWeight: '700',
                lineHeight: 20,
              }}
            >
              ✕
            </Text>
          </AnimatedView>
        </AnimatedView>
      </View>
    );
  })();

  const dockTranslateYAnim = dockTranslateYAnimRef.current;
  const dockOpacityAnim = dockOpacityAnimRef.current;
  const canAnimateDock = Boolean(
    AnimatedView && dockTranslateYAnim && dockOpacityAnim
  );
  const DockContainer =
    canAnimateDock && AnimatedView ? AnimatedView : View;
  const dockContainerStyle = {
    position: 'absolute' as const,
    left: 16,
    right: 16,
    ...(dockAtTop
      ? { top: 48 }
      : canAnimateDock && dockTranslateYAnim
        ? {
            bottom: baseDockBottom,
            transform: [{ translateY: dockTranslateYAnim }],
          }
        : { bottom: dockBottom }),
    ...(canAnimateDock && dockOpacityAnim ? { opacity: dockOpacityAnim } : {}),
    backgroundColor: 'rgba(14, 14, 18, 0.96)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.2)',
    borderRadius: 18,
    padding: 12,
    gap: 10,
    shadowColor: '#000000',
    shadowOpacity: 0.65,
    shadowRadius: 20,
    shadowOffset: { width: 0, height: 10 },
    elevation: 14,
  };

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

      {/* Non-interactive morph overlay during idle <-> armed transition so the
          wide pill fades out in place while the red ring grows smoothly to the
          44pt armed chip without ever being clipped by the 44pt touch target. */}
      {pillTransitionLayer}

      {/* Floating note dock once at least one circle is drawn (hidden during capture) */}
      {dockVisible && (
        <DockContainer style={dockContainerStyle}>
          <TextInput
            value={note}
            onChangeText={setNote}
            placeholder="What should change?"
            placeholderTextColor="rgba(255, 255, 255, 0.45)"
            multiline
            autoFocus
            editable={!saving}
            style={{
              backgroundColor: 'rgba(255, 255, 255, 0.08)',
              color: '#FFFFFF',
              borderWidth: 1,
              borderColor: 'rgba(255, 255, 255, 0.14)',
              borderRadius: 10,
              paddingHorizontal: 12,
              paddingVertical: 10,
              fontSize: 16,
              lineHeight: 22,
              minHeight: 44,
              maxHeight: 140,
              textAlignVertical: 'top',
            }}
          />
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'flex-end',
              gap: 8,
            }}
          >
            <Pressable
              onPress={() => {
                if (strokes.length <= 1) {
                  clearAll();
                } else {
                  setStrokes((prev) => prev.slice(0, -1));
                }
              }}
              disabled={saving}
              accessibilityRole="button"
              accessibilityLabel="Undo last stroke"
              style={{
                minHeight: 44,
                minWidth: 64,
                paddingHorizontal: 14,
                borderRadius: 10,
                backgroundColor: 'rgba(255, 255, 255, 0.1)',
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
                Undo
              </Text>
            </Pressable>
            <Pressable
              onPress={clearAll}
              disabled={saving}
              accessibilityRole="button"
              accessibilityLabel="Cancel feedback"
              style={{
                minHeight: 44,
                minWidth: 64,
                paddingHorizontal: 14,
                borderRadius: 10,
                backgroundColor: 'rgba(255, 255, 255, 0.1)',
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
              onPress={() => void handleSave()}
              disabled={saving}
              accessibilityRole="button"
              accessibilityLabel="Save feedback"
              style={{
                minHeight: 44,
                minWidth: 72,
                paddingHorizontal: 18,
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
                {saving ? 'Saving…' : 'Save'}
              </Text>
            </Pressable>
          </View>
        </DockContainer>
      )}

      {/* Confirmation / error toast (hidden during capture) */}
      {toast && !capturing && (
        <View
          pointerEvents="none"
          style={{
            position: 'absolute',
            left: 16,
            right: 16,
            bottom: hasStrokes && !dockAtTop ? dockBottom + 132 : Math.max(0, Math.round(bottomOffset)) + 26,
            alignItems: 'center',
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
        </View>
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
