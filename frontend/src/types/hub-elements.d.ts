/* The Hub kit's custom elements (registered by defineHubElements() in main.tsx), as JSX intrinsic elements. Their
   properties (auth, labels, config, load) are set from the React wrappers through refs, not as JSX props. */
import type { DetailedHTMLProps, HTMLAttributes } from "react";

type HubElementProps = DetailedHTMLProps<HTMLAttributes<HTMLElement>, HTMLElement>;

declare global {
  namespace JSX {
    interface IntrinsicElements {
      "hub-profile-menu": HubElementProps & { "no-settings"?: boolean; "settings-label"?: string };
      "hub-settings": HubElementProps & { "hash-nav"?: boolean };
      "hub-app-header": HubElementProps & { "app-name"?: string; "app-icon"?: string; "home-href"?: string };
      "hub-changelog": HubElementProps & { version?: string; "app-id"?: string; lang?: string; langs?: string };
    }
  }
}

export {};
