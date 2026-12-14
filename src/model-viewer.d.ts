import type { DetailedHTMLProps, HTMLAttributes } from "react";
declare module "react" {
  namespace JSX {
    interface IntrinsicElements {
      "model-viewer": DetailedHTMLProps<HTMLAttributes<HTMLElement>, HTMLElement> & {
        src?: string; "ios-src"?: string; alt?: string; ar?: boolean | string; "ar-modes"?: string; "ar-scale"?: string; "ar-placement"?: string;
        "camera-controls"?: boolean | string; "auto-rotate"?: boolean | string; "shadow-intensity"?: string; "environment-image"?: string; exposure?: string;
        "touch-action"?: string; poster?: string; loading?: string; reveal?: string; "interaction-prompt"?: string; scale?: string;
      };
    }
  }
}
