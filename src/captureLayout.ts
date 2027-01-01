import type { RectLike } from './designContext';

export interface CaptureStyleLike {
  display?: string;
  position?: string;
  float?: string;
  transform?: string;
  left?: string;
  right?: string;
  direction?: string;
  writingMode?: string;
  flexDirection?: string;
  flexWrap?: string;
  gridTemplateColumns?: string;
  borderLeftWidth?: string;
  borderRightWidth?: string;
  paddingLeft?: string;
  paddingRight?: string;
}

export interface MutableStyleLike {
  setProperty(name: string, value: string, priority?: string): void;
}

export interface RootCaptureLayout {
  marginTop: number;
  marginRight: number;
  marginBottom: number;
  marginLeft: number;
  marginInlineStart: number;
  marginInlineEnd: number;
  marginBlockStart: number;
  marginBlockEnd: number;
  width: number | null;
  height: number | null;
  transform: string | null;
  transformOrigin: string | null;
  useLogicalMargins: boolean;
}

export interface HorizontalAlignmentFix {
  marginLeft: number;
  marginRight: number;
  marginInlineStart: number;
  marginInlineEnd: number;
  useLogicalMargins: boolean;
  alignSelf?: 'flex-start';
  justifySelf?: 'start';
}

function roundPx(value: number): number {
  const rounded = Math.round(value * 100) / 100;
  return Object.is(rounded, -0) ? 0 : rounded;
}

function isNonZeroCssLength(value: string | undefined): boolean {
  if (!value || value === 'auto') return false;
  const parsed = parseFloat(value);
  return Number.isFinite(parsed) && Math.abs(parsed) > 0.5;
}

function isSingleColumnGrid(gridTemplateColumns: string | undefined): boolean {
  if (!gridTemplateColumns || gridTemplateColumns === 'none') {
    return true;
  }
  const tracks = gridTemplateColumns.trim().split(/\s+/).filter(Boolean);
  return tracks.length <= 1;
}

export function isTransparentColor(value: string | undefined): boolean {
  const trimmed = (value ?? '').trim();
  if (!trimmed || trimmed.toLowerCase() === 'transparent') {
    return true;
  }
  // Legacy comma syntax: rgba(r, g, b, 0) / hsla(h, s, l, 0)
  if (/^(?:rgba|hsla)\([^)]*,\s*0(?:\.0+)?%?\s*\)$/i.test(trimmed)) {
    return true;
  }
  // Modern CSS Color 4 slash syntax: rgb(0 0 0 / 0), oklab(... / 0), oklch(... / 0%)
  if (/\/\s*0(?:\.0+)?%?\s*\)$/.test(trimmed)) {
    return true;
  }
  return false;
}

/**
 * Resolves the effective viewport canvas background color following CSS
 * Backgrounds Level 3 propagation (`<html>` first, then `<body>`).
 */
export function resolvePageBackgroundColor(
  htmlBackgroundColor: string | undefined,
  bodyBackgroundColor: string | undefined
): string | undefined {
  if (!isTransparentColor(htmlBackgroundColor)) {
    return htmlBackgroundColor!.trim();
  }
  if (!isTransparentColor(bodyBackgroundColor)) {
    return bodyBackgroundColor!.trim();
  }
  return undefined;
}

/**
 * Computes explicit inline layout styles for the cloned `<body>` root inside
 * `modern-screenshot`'s `<foreignObject>`.
 *
 * `modern-screenshot` strips all `margin-*` properties from the root node,
 * which causes the `<foreignObject>` UA stylesheet (`body { margin: 8px }`)
 * to shift the entire captured page by (+8px, +8px) and forces `width`/`height`
 * to the viewport size (discarding scrollbar width or centered `<body>` widths).
 */
export function computeRootCaptureLayout(params: {
  bodyRect: RectLike;
  viewport: { width: number; height: number };
  scroll: { x: number; y: number };
  bodyStyle?: Pick<CaptureStyleLike, 'display' | 'direction' | 'writingMode'>;
}): RootCaptureLayout {
  const { bodyRect, viewport, scroll, bodyStyle = {} } = params;
  const isScrolled = scroll.x !== 0 || scroll.y !== 0;

  const marginTop = isScrolled ? 0 : roundPx(bodyRect.top);
  const marginLeft = isScrolled ? 0 : roundPx(bodyRect.left);
  const marginRight = 0;
  const marginBottom = 0;

  const useLogicalMargins =
    !bodyStyle.writingMode || bodyStyle.writingMode === 'horizontal-tb';
  const isRtl = bodyStyle.direction === 'rtl';

  const display = bodyStyle.display ?? '';
  const isBodyFlexOrGrid =
    display === 'flex' ||
    display === 'inline-flex' ||
    display === 'grid' ||
    display === 'inline-grid';

  const width = bodyRect.width > 0 ? roundPx(bodyRect.width) : null;
  const height =
    bodyRect.height > viewport.height || (isBodyFlexOrGrid && bodyRect.height > 0)
      ? roundPx(bodyRect.height)
      : null;

  return {
    marginTop,
    marginRight,
    marginBottom,
    marginLeft,
    marginInlineStart: isRtl ? marginRight : marginLeft,
    marginInlineEnd: isRtl ? marginLeft : marginRight,
    marginBlockStart: marginTop,
    marginBlockEnd: marginBottom,
    width,
    height,
    transform: isScrolled
      ? `translate(${roundPx(bodyRect.left)}px, ${roundPx(bodyRect.top)}px)`
      : null,
    transformOrigin: isScrolled ? 'top left' : null,
    useLogicalMargins,
  };
}

export function applyRootCaptureLayout(
  style: MutableStyleLike,
  layout: RootCaptureLayout
): void {
  style.setProperty('margin-top', `${layout.marginTop}px`, 'important');
  style.setProperty('margin-right', `${layout.marginRight}px`, 'important');
  style.setProperty('margin-bottom', `${layout.marginBottom}px`, 'important');
  style.setProperty('margin-left', `${layout.marginLeft}px`, 'important');
  if (layout.useLogicalMargins) {
    style.setProperty('margin-block-start', `${layout.marginBlockStart}px`, 'important');
    style.setProperty('margin-block-end', `${layout.marginBlockEnd}px`, 'important');
    style.setProperty('margin-inline-start', `${layout.marginInlineStart}px`, 'important');
    style.setProperty('margin-inline-end', `${layout.marginInlineEnd}px`, 'important');
  }
  if (layout.width !== null) {
    style.setProperty('width', `${layout.width}px`, 'important');
    if (layout.useLogicalMargins) {
      style.setProperty('inline-size', `${layout.width}px`, 'important');
    }
  }
  if (layout.height !== null) {
    style.setProperty('height', `${layout.height}px`, 'important');
    if (layout.useLogicalMargins) {
      style.setProperty('block-size', `${layout.height}px`, 'important');
    }
  }
  if (layout.transform !== null) {
    style.setProperty('transform', layout.transform, 'important');
    if (layout.transformOrigin !== null) {
      style.setProperty('transform-origin', layout.transformOrigin, 'important');
    }
  }
}

/**
 * Computes explicit physical + logical horizontal margins (and flex/grid
 * self-alignment overrides) for a horizontally-offset in-flow element inside a
 * vertical or single-column container (e.g. a flex-column `<main class="mx-auto
 * w-full max-w-[1200px] flex-1">`).
 *
 * Locking the element's live pixel offset on the cloned node prevents
 * `modern-screenshot`'s computed-style diffing or SVG `<foreignObject>` layout
 * from collapsing `margin-inline: auto` / `margin: 0 auto` flex or block
 * children back to the left edge (`x = 0`).
 */
export function computeHorizontalAlignmentFix(params: {
  elRect: RectLike;
  parentRect: RectLike;
  elStyle: CaptureStyleLike;
  parentStyle: CaptureStyleLike;
  parentScrollLeft?: number;
  parentOffsetWidth?: number;
  inFlowSiblingCount?: number;
  parentHasFloatedChild?: boolean;
}): HorizontalAlignmentFix | null {
  const {
    elRect,
    parentRect,
    elStyle,
    parentStyle,
    parentScrollLeft = 0,
    parentOffsetWidth,
    inFlowSiblingCount,
    parentHasFloatedChild = false,
  } = params;

  if (elRect.width <= 0 || elRect.height <= 0 || parentRect.width <= 0) {
    return null;
  }
  if (Math.abs(parentScrollLeft) > 0.5) {
    return null;
  }

  const elDisplay = elStyle.display ?? '';
  if (
    elDisplay === 'none' ||
    elDisplay === 'contents' ||
    elDisplay.startsWith('table-')
  ) {
    return null;
  }

  const elPosition = elStyle.position ?? 'static';
  if (elPosition === 'absolute' || elPosition === 'fixed') {
    return null;
  }
  if (
    elPosition === 'relative' &&
    (isNonZeroCssLength(elStyle.left) || isNonZeroCssLength(elStyle.right))
  ) {
    return null;
  }

  if (elStyle.float && elStyle.float !== 'none') {
    return null;
  }
  if (elStyle.transform && elStyle.transform !== 'none') {
    return null;
  }
  if (parentStyle.transform && parentStyle.transform !== 'none') {
    return null;
  }

  // Skip subtrees scaled by an ancestor CSS transform so scaled viewport pixels
  // are never written as unscaled CSS margin lengths.
  if (parentOffsetWidth && parentOffsetWidth > 0) {
    const scaleX = parentRect.width / parentOffsetWidth;
    if (!Number.isFinite(scaleX) || Math.abs(scaleX - 1) > 0.02) {
      return null;
    }
  }

  const parentDisplay = parentStyle.display ?? '';
  const isFlexParent =
    parentDisplay === 'flex' || parentDisplay === 'inline-flex';
  const isGridParent =
    parentDisplay === 'grid' || parentDisplay === 'inline-grid';
  const isBlockParent =
    parentDisplay === 'block' ||
    parentDisplay === 'flow-root' ||
    parentDisplay === 'list-item';

  let mode: 'flex-column' | 'flex-row-single' | 'grid-single-col' | 'block' | null =
    null;

  if (isFlexParent) {
    const wrap = parentStyle.flexWrap ?? 'nowrap';
    const dir = parentStyle.flexDirection ?? 'row';
    if (wrap === 'nowrap') {
      if (dir === 'column' || dir === 'column-reverse') {
        mode = 'flex-column';
      } else if (
        (dir === 'row' || dir === 'row-reverse') &&
        inFlowSiblingCount === 1
      ) {
        mode = 'flex-row-single';
      }
    }
  } else if (isGridParent) {
    if (isSingleColumnGrid(parentStyle.gridTemplateColumns)) {
      mode = 'grid-single-col';
    }
  } else if (isBlockParent) {
    if (!elDisplay.startsWith('inline') && !parentHasFloatedChild) {
      mode = 'block';
    }
  }

  if (!mode) {
    return null;
  }

  const parentBorderLeft = parseFloat(parentStyle.borderLeftWidth ?? '0') || 0;
  const parentBorderRight = parseFloat(parentStyle.borderRightWidth ?? '0') || 0;
  const parentPadLeft = parseFloat(parentStyle.paddingLeft ?? '0') || 0;
  const parentPadRight = parseFloat(parentStyle.paddingRight ?? '0') || 0;

  const parentRight =
    parentRect.right !== undefined
      ? parentRect.right
      : parentRect.left + parentRect.width;
  const elRight =
    elRect.right !== undefined ? elRect.right : elRect.left + elRect.width;

  const parentContentLeft = parentRect.left + parentBorderLeft + parentPadLeft;
  const parentContentRight = parentRight - parentBorderRight - parentPadRight;

  const offsetLeft = elRect.left - parentContentLeft;
  const offsetRight = parentContentRight - elRight;

  // Skip children that overflow or use intentional negative horizontal margins.
  if (offsetLeft < -0.5 || offsetRight < -0.5) {
    return null;
  }

  const parentRtl = parentStyle.direction === 'rtl';
  if (parentRtl ? offsetRight <= 0.5 : offsetLeft <= 0.5) {
    return null;
  }

  const marginLeft = Math.max(0, roundPx(offsetLeft));
  const marginRight = Math.max(0, roundPx(offsetRight));

  const useLogicalMargins =
    (!elStyle.writingMode || elStyle.writingMode === 'horizontal-tb') &&
    (!parentStyle.writingMode || parentStyle.writingMode === 'horizontal-tb');
  const elRtl = (elStyle.direction ?? parentStyle.direction) === 'rtl';

  const fix: HorizontalAlignmentFix = {
    marginLeft,
    marginRight,
    marginInlineStart: elRtl ? marginRight : marginLeft,
    marginInlineEnd: elRtl ? marginLeft : marginRight,
    useLogicalMargins,
  };

  if (mode === 'flex-column') {
    fix.alignSelf = 'flex-start';
  } else if (mode === 'grid-single-col') {
    fix.justifySelf = 'start';
  }

  return fix;
}

export function applyHorizontalAlignmentFix(
  style: MutableStyleLike,
  fix: HorizontalAlignmentFix
): void {
  style.setProperty('margin-left', `${fix.marginLeft}px`, 'important');
  style.setProperty('margin-right', `${fix.marginRight}px`, 'important');
  if (fix.useLogicalMargins) {
    style.setProperty(
      'margin-inline-start',
      `${fix.marginInlineStart}px`,
      'important'
    );
    style.setProperty(
      'margin-inline-end',
      `${fix.marginInlineEnd}px`,
      'important'
    );
  }
  if (fix.alignSelf) {
    style.setProperty('align-self', fix.alignSelf, 'important');
  }
  if (fix.justifySelf) {
    style.setProperty('justify-self', fix.justifySelf, 'important');
  }
}

export function applyPinnedCloneLayout(
  style: MutableStyleLike,
  entry: {
    top: number;
    left: number;
    width: number;
    height: number;
    zIndex?: string;
  }
): void {
  style.setProperty('position', 'fixed', 'important');
  style.setProperty('inset', 'auto', 'important');
  style.setProperty('inset-block', 'auto', 'important');
  style.setProperty('inset-inline', 'auto', 'important');
  style.setProperty('top', `${entry.top}px`, 'important');
  style.setProperty('left', `${entry.left}px`, 'important');
  style.setProperty('right', 'auto', 'important');
  style.setProperty('bottom', 'auto', 'important');
  style.setProperty('width', `${entry.width}px`, 'important');
  style.setProperty('height', `${entry.height}px`, 'important');
  style.setProperty('inline-size', `${entry.width}px`, 'important');
  style.setProperty('block-size', `${entry.height}px`, 'important');
  style.setProperty('box-sizing', 'border-box', 'important');
  style.setProperty('margin', '0px', 'important');
  style.setProperty('margin-inline', '0px', 'important');
  style.setProperty('margin-block', '0px', 'important');
  style.setProperty('transform', 'none', 'important');
  if (entry.zIndex && entry.zIndex !== 'auto') {
    style.setProperty('z-index', entry.zIndex, 'important');
  }
}

export interface IframeBorderRadiusStyleLike {
  borderTopLeftRadius?: string;
  borderTopRightRadius?: string;
  borderBottomRightRadius?: string;
  borderBottomLeftRadius?: string;
}

export interface IframeCompositeGeometry {
  x: number;
  y: number;
  width: number;
  height: number;
  scaleX: number;
  scaleY: number;
  radii: [number, number, number, number];
}

function parseCornerRadiusPx(
  raw: string | undefined,
  radiusScale: number,
  minDimension: number
): number {
  if (!raw) return 0;
  const firstToken = raw.trim().split(/\s+/)[0];
  if (!firstToken) return 0;
  if (firstToken.endsWith('%')) {
    const pct = parseFloat(firstToken);
    if (!Number.isFinite(pct) || pct <= 0) return 0;
    return (pct / 100) * minDimension;
  }
  const px = parseFloat(firstToken);
  if (!Number.isFinite(px) || px <= 0) return 0;
  return px * radiusScale;
}

/**
 * Computes the on-screen viewport box and scaled, overlap-clamped corner radii
 * needed to composite a same-origin `<iframe>` snapshot onto the outer canvas.
 */
export function computeIframeCompositeGeometry(params: {
  rect: RectLike;
  offsetWidth?: number;
  offsetHeight?: number;
  borderRadiusStyle?: IframeBorderRadiusStyleLike;
  viewport: { width: number; height: number };
}): IframeCompositeGeometry | null {
  const {
    rect,
    offsetWidth = 0,
    offsetHeight = 0,
    borderRadiusStyle = {},
    viewport,
  } = params;

  if (
    !Number.isFinite(rect.left) ||
    !Number.isFinite(rect.top) ||
    !Number.isFinite(rect.width) ||
    !Number.isFinite(rect.height) ||
    rect.width <= 0 ||
    rect.height <= 0
  ) {
    return null;
  }

  if (
    rect.left + rect.width <= 0 ||
    rect.top + rect.height <= 0 ||
    rect.left >= viewport.width ||
    rect.top >= viewport.height
  ) {
    return null;
  }

  const scaleX = offsetWidth > 0 ? rect.width / offsetWidth : 1;
  const scaleY = offsetHeight > 0 ? rect.height / offsetHeight : 1;
  const radiusScale = Math.min(scaleX, scaleY);
  const minDim = Math.min(rect.width, rect.height);

  let tl = parseCornerRadiusPx(
    borderRadiusStyle.borderTopLeftRadius,
    radiusScale,
    minDim
  );
  let tr = parseCornerRadiusPx(
    borderRadiusStyle.borderTopRightRadius,
    radiusScale,
    minDim
  );
  let br = parseCornerRadiusPx(
    borderRadiusStyle.borderBottomRightRadius,
    radiusScale,
    minDim
  );
  let bl = parseCornerRadiusPx(
    borderRadiusStyle.borderBottomLeftRadius,
    radiusScale,
    minDim
  );

  // CSS Backgrounds & Borders Level 3 corner overlap reduction
  const ratios = [1];
  if (tl + tr > 0) ratios.push(rect.width / (tl + tr));
  if (bl + br > 0) ratios.push(rect.width / (bl + br));
  if (tl + bl > 0) ratios.push(rect.height / (tl + bl));
  if (tr + br > 0) ratios.push(rect.height / (tr + br));
  const f = Math.min(...ratios);
  if (f < 1) {
    tl *= f;
    tr *= f;
    br *= f;
    bl *= f;
  }

  return {
    x: roundPx(rect.left),
    y: roundPx(rect.top),
    width: roundPx(rect.width),
    height: roundPx(rect.height),
    scaleX: roundPx(scaleX),
    scaleY: roundPx(scaleY),
    radii: [roundPx(tl), roundPx(tr), roundPx(br), roundPx(bl)],
  };
}
