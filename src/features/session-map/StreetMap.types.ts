import type { SessionMapRoute } from "../../domain/sessionMap";
export interface StreetMapProps {
  readonly route: SessionMapRoute;
  readonly plannedRoute?: SessionMapRoute | undefined;
  readonly expanded?: boolean;
  readonly selected: number;
  readonly onSelect: (index: number) => void;
  readonly onError: () => void;
}
