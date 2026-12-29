import { StyleSheet } from 'react-native';

import tokens from './tokens.json';

export const { spacing, radius, typography, minimumTouchTarget } = tokens;
export type Colors = typeof tokens.light;

function createStyles(colors: Colors) {
  const { xs, sm, md, lg, page, xl, xxl } = spacing;
  const touch = { minHeight: minimumTouchTarget, minWidth: minimumTouchTarget };
  const border = { borderColor: colors.border, borderWidth: 1 };
  return StyleSheet.create({
    screen: { flex: 1, backgroundColor: colors.background },
    content: { paddingHorizontal: page, paddingTop: lg, paddingBottom: xxl, gap: xl, maxWidth: 640, alignSelf: 'center', width: '100%' },
    detailContent: { paddingTop: sm, gap: lg },
    back: { ...touch, alignItems: 'center', justifyContent: 'center', marginLeft: -md },
    destructive: { borderColor: colors.negative },
    destructiveText: { color: colors.negative },
    softPanel: { backgroundColor: colors.primarySoft, borderRadius: radius.card, padding: lg, gap: sm },
    coreContent: { paddingTop: sm, gap: md },
    authContent: { flexGrow: 1, justifyContent: 'center', gap: lg, maxWidth: 480 },
    centered: { flex: 1, backgroundColor: colors.background, justifyContent: 'center', alignItems: 'center' },
    heading: { gap: xs, flexShrink: 1 },
    brandedHeading: { flexDirection: 'row', alignItems: 'center', gap: sm, flexShrink: 1 },
    title: { flexShrink: 1, color: colors.text, fontSize: typography.screenTitle, fontWeight: '700', letterSpacing: -0.6 },
    muted: { color: colors.textMuted, fontSize: typography.support, lineHeight: 20 },
    body: { color: colors.text, fontSize: typography.body, lineHeight: 23 },
    section: { gap: md },
    sectionHeading: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: sm },
    sectionTitle: { color: colors.text, fontSize: typography.sectionTitle, fontWeight: '600', flexShrink: 1 },
    card: { ...border, backgroundColor: colors.surface, borderRadius: radius.card, padding: lg, gap: md },
    hero: { backgroundColor: colors.hero, borderColor: colors.hero, borderRadius: radius.hero, padding: page, gap: sm },
    heroLabel: { color: colors.onHeroMuted, fontSize: typography.body, fontWeight: '600' },
    heroValue: { color: colors.onHero, fontSize: typography.heroAmount, fontWeight: '700', fontVariant: ['tabular-nums'], letterSpacing: -1 },
    heroNote: { color: colors.onHeroMuted, fontSize: typography.support },
    link: { ...touch, color: colors.primary, fontSize: typography.rowTitle, fontWeight: '600', paddingVertical: md, flexShrink: 1 },
    row: { ...touch, flexDirection: 'row', alignItems: 'center', gap: sm, paddingVertical: xs },
    stackedRow: { flexDirection: 'column', alignItems: 'stretch', gap: xs },
    rowLabel: { flex: 1, gap: xs },
    rowTitle: { color: colors.text, fontSize: typography.rowTitle, fontWeight: '600' },
    rowValue: { color: colors.text, fontSize: typography.rowTitle, fontWeight: '600', fontVariant: ['tabular-nums'], flexShrink: 1, textAlign: 'right' },
    stackedValue: { textAlign: 'left' },
    badge: { alignSelf: 'flex-start', color: colors.warning, backgroundColor: colors.warningBackground,
      fontSize: typography.caption, fontWeight: '600', borderRadius: radius.small, paddingHorizontal: sm, paddingVertical: xs },
    pressed: { opacity: 0.65 },
    metrics: { flexDirection: 'row', flexWrap: 'wrap', gap: md },
    metric: { flexBasis: '45%', flexGrow: 1, gap: xs },
    fullMetric: { flexBasis: '100%' },
    metricValue: { color: colors.text, fontSize: typography.sectionTitle, fontWeight: '600', fontVariant: ['tabular-nums'] },
    chartAmount: { color: colors.text, fontSize: typography.screenTitle, fontWeight: '700', fontVariant: ['tabular-nums'] },
    track: { height: sm, backgroundColor: colors.primarySoft, borderRadius: radius.pill, overflow: 'hidden' },
    thinTrack: { height: 6 },
    overFill: { backgroundColor: colors.negative },
    fill: { height: '100%', backgroundColor: colors.primary, borderRadius: radius.pill },
    action: { ...touch, ...border, borderRadius: radius.control, paddingHorizontal: lg, paddingVertical: sm,
      alignItems: 'center', justifyContent: 'center' },
    actionPrimary: { minHeight: 52, backgroundColor: colors.primary, borderColor: colors.primary },
    actionText: { color: colors.primary, fontSize: typography.body, fontWeight: '600', textAlign: 'center' },
    actionPrimaryText: { color: colors.onPrimary },
    input: { ...touch, ...border, color: colors.text, fontSize: typography.body, backgroundColor: colors.surface,
      padding: md, borderRadius: radius.control },
    inputLabel: { color: colors.text, fontSize: typography.rowTitle, fontWeight: '600' },
    choiceGroup: { gap: sm },
    choices: { flexDirection: 'row', flexWrap: 'wrap', gap: sm },
    choice: { ...touch, ...border, maxWidth: '100%', borderRadius: radius.pill, justifyContent: 'center',
      alignItems: 'center', paddingHorizontal: md, paddingVertical: sm },
    selected: { backgroundColor: colors.primarySoft, borderColor: colors.primary },
    choiceText: { fontSize: typography.support, fontWeight: '600', color: colors.text },
    error: { color: colors.negative, fontSize: typography.support },
  });
}

export const themes = {
  light: { colors: tokens.light, styles: createStyles(tokens.light) },
  dark: { colors: tokens.dark, styles: createStyles(tokens.dark) },
};
