import { Image } from 'react-native';
import Svg, { G, Path } from 'react-native-svg';

import { useTheme } from '../theme/ThemeProvider';
import { radius } from '../theme/styles';

export function BrandMark() {
  return <Image source={require('../../assets/finly-icon.png')} accessible={false}
    style={{ width: 36, height: 36, borderRadius: radius.small }} />;
}

// Outlined lettering from the approved wordmark. No custom font is needed.
export function Wordmark() {
  const { colors } = useTheme();
  return <Svg width={212} height={72} viewBox="0 0 265 90" accessible accessibilityRole="image" accessibilityLabel="Finly">
    <G transform="translate(-20 -22) scale(0.125)" fill="none" stroke={colors.primary} strokeLinecap="round" strokeLinejoin="round">
      <Path d="M402 725 V420 Q402 299 523 299 H683" strokeWidth={98} />
      <Path d="M512 508 H629" strokeWidth={88} />
    </G>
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
