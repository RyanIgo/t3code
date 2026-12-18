import { useMediaQuery } from "~/hooks/useMediaQuery";

/** This is a phone (the sidebar's own width): the phone review's layout applies. */
export function usePhoneFixes(): boolean {
  return useMediaQuery("(max-width: 767px)");
}
