import {
  Chakra_Petch,
  Cinzel,
  EB_Garamond,
  IBM_Plex_Mono,
  IBM_Plex_Sans,
  JetBrains_Mono,
  Onest,
  Sora,
} from "next/font/google";

/*
 * Every theme's families, each exposed as a CSS variable named after the
 * family. themes.css maps the active theme's --font-heading, --font-sans, and
 * --font-mono onto these. Nothing is preloaded, so the browser downloads only
 * the faces the active theme uses; a Fantasy page never fetches Sora.
 */

const sora = Sora({
  subsets: ["latin"],
  preload: false,
  variable: "--font-sora",
});

const onest = Onest({
  subsets: ["latin"],
  preload: false,
  variable: "--font-onest",
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ["latin"],
  preload: false,
  variable: "--font-jetbrains-mono",
});

const ibmPlexSans = IBM_Plex_Sans({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  preload: false,
  variable: "--font-ibm-plex-sans",
});

const ibmPlexMono = IBM_Plex_Mono({
  subsets: ["latin"],
  weight: ["400", "500"],
  preload: false,
  variable: "--font-ibm-plex-mono",
});

const cinzel = Cinzel({
  subsets: ["latin"],
  weight: ["500", "700"],
  preload: false,
  variable: "--font-cinzel",
});

const ebGaramond = EB_Garamond({
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  style: ["normal", "italic"],
  preload: false,
  variable: "--font-eb-garamond",
});

const chakraPetch = Chakra_Petch({
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  preload: false,
  variable: "--font-chakra-petch",
});

/** The variable classes for every family; set on <html>. */
export const fontVariables = [
  sora,
  onest,
  jetbrainsMono,
  ibmPlexSans,
  ibmPlexMono,
  cinzel,
  ebGaramond,
  chakraPetch,
]
  .map((font) => font.variable)
  .join(" ");
