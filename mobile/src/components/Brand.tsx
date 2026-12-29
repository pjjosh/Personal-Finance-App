import { Image } from 'react-native';
import Svg, { G, Path } from 'react-native-svg';

import { useTheme } from '../theme/ThemeProvider';
import { radius } from '../theme/styles';

export function BrandMark({ size = 36 }: { size?: number }) {
  return <Image source={require('../../assets/finly-icon.png')} accessible={false}
    style={{ width: size, height: size, borderRadius: size > 70 ? size / 4 : size > 40 ? radius.control : radius.small }} />;
}

// Outlined lettering from the approved wordmark. No custom font is needed.
export function Wordmark({ lettersOnly = false }: { lettersOnly?: boolean } = {}) {
  const { colors } = useTheme();
  return <Svg width={lettersOnly ? 97 : 212} height={lettersOnly ? 42 : 72}
    viewBox={lettersOnly ? '91 12 164 71' : '0 0 265 90'} accessible accessibilityRole="image" accessibilityLabel="Finly">
    {!lettersOnly && <G transform="translate(-20 -22) scale(0.125)" fill="none" stroke={colors.primary} strokeLinecap="round" strokeLinejoin="round">
      <Path d="M402 725 V420 Q402 299 523 299 H683" strokeWidth={98} />
      <Path d="M512 508 H629" strokeWidth={88} />
    </G>}
    <G fill={colors.text} transform="translate(92 66) scale(0.03125 -0.03125)">
      <Path transform="translate(0 0)" d="M135 0V1490H1115V1237H440V821H1049V572H440V0Z" />
      <Path transform="translate(1167 0)" d="M128 0V1118H428V0ZM278 1264Q210 1264 162.0 1309.0Q114 1354 114 1418Q114 1482 162.0 1527.0Q210 1572 278 1572Q346 1572 394.5 1527.5Q443 1483 443 1418Q443 1354 394.5 1309.0Q346 1264 278 1264Z" />
      <Path transform="translate(1687 0)" d="M428 647V0H128V1118H411L416 839H398Q442 979 531.5 1055.5Q621 1132 763 1132Q879 1132 965.5 1081.5Q1052 1031 1099.5 936.5Q1147 842 1147 711V0H847V659Q847 763 793.5 822.0Q740 881 645 881Q582 881 532.5 853.5Q483 826 455.5 774.0Q428 722 428 647Z" />
      <Path transform="translate(2927 0)" d="M428 1490V0H128V1490Z" />
      <Path transform="translate(3447 0)" d="M120 -396 189 -170 226 -179Q286 -195 333.0 -188.0Q380 -181 408.5 -150.0Q437 -119 443 -63L451 -3L31 1118H350L538 538Q572 428 593.5 318.0Q615 208 643 88H573Q600 208 627.0 318.5Q654 429 690 538L886 1118H1201L726 -132Q692 -222 639.0 -288.0Q586 -354 507.0 -390.0Q428 -426 316 -426Q256 -426 204.0 -417.5Q152 -409 120 -396Z" />
    </G>
  </Svg>;
}

const paths = {
  mail: 'M3 5h18v14H3zM3 6l9 7 9-7',
  note: 'M5 3h14v13l-5 5H5zM14 21v-5h5M9 8h6m-6 4h4',
  utilities: 'M2 8a16 16 0 0 1 20 0M5 12a11 11 0 0 1 14 0m-11 4a6 6 0 0 1 8 0m-4 4h.1',
  search: 'M15.5 15.5 21 21M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 0 1 15 0',
  filters: 'M3 6h18M3 12h18M3 18h18M8 3v6m8 0v6m-5 0v6',
  groceries: 'M2 3h3l2.5 12h12l2-9h-15m2 13a1 1 0 1 0 2 0 1 1 0 1 0-2 0m7 0a1 1 0 1 0 2 0 1 1 0 1 0-2 0',
  coffee: 'M3 5h13v8a5 5 0 0 1-5 5H8a5 5 0 0 1-5-5zm13 2h2a3 3 0 0 1 0 6h-2M2 21h20',
  other: 'M5 12h.1m7 0h.1m7 0h.1',
  income: 'M3 6h18v13H3zm5 6h8M12 9v6M8 6V3h8v3',
  calendar: 'M3 5h18v16H3zm4-2v4m10-4v4M3 10h18',
  previous: 'M15 5l-7 7 7 7',
  dining: 'M5 3v6a3 3 0 0 0 6 0V3m-3 0v18m10-18c-3 2-4 7-2 10h3v8',
  transport: 'M3 10l2-5h14l2 5v7H3zm0 3h18m-15 4v3m12-3v3M6 14h1m10 0h1',
  check: 'M4 12l5 5L20 6',
  bank: 'M3 9l9-6 9 6M4 20h16M6 10v7m6-7v7m6-7v7',
  sync: 'M20 7a9 9 0 0 0-15 1m-2-5v5h5m-4 9a9 9 0 0 0 15-1m2 5v-5h-5',
  theme: 'M20 15A9 9 0 1 1 9 4a8 8 0 0 0 11 11z',
  face: 'M3 8V3h5m8 0h5v5m0 8v5h-5m-8 0H3v-5M8 10v1m8-1v1m-8 4q4 4 8 0M12 9v4',
  download: 'M12 3v12m-5-5 5 5 5-5M3 17v4h18v-4',
  eye: 'M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7zm13 0a3 3 0 1 1-6 0 3 3 0 0 1 6 0',
  trash: 'M4 6h16m-14 0 1 15h10l1-15M9 6V3h6v3m-5 4v7m4-7v7',
  logout: 'M10 3H4v18h6m3-5 4-4-4-4m4 4h6',
  target: 'M21 12a9 9 0 1 1-9-9m4 9a4 4 0 1 1-4-4m0 4 8-8m-4 0h4v4',

  home: 'M3 10.5 12 3l9 7.5V21h-6v-7H9v7H3z',
  activity: 'M3 7h16m-4-4 4 4-4 4M21 17H5m4-4-4 4 4 4',
  budget: 'M4 20V11m5 9V4m6 16v-7m5 7V7',
  accounts: 'M3 6h18v14H3zM3 10h18m-14 5h4',
  settings: 'M9 3h6l.7 3 2 .9 2.6-.9 2 3.5-2 2v2l2 2-2 3.5-2.6-.9-2 .9-.7 3H9l-.7-3-2-.9-2.6.9-2-3.5 2-2v-2l-2-2L3.7 6l2.6.9 2-.9z M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0',
  chevron: 'M9 5l7 7-7 7',
};

export type IconName = keyof typeof paths;

export function Icon({ name, size = 22, color }: { name: IconName; size?: number; color?: string }) {
  const { colors } = useTheme();
  return <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color ?? colors.primary}
    strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} accessible={false} pointerEvents="none">
    <Path d={paths[name]} />
  </Svg>;
}
