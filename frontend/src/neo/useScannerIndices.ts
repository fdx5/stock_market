import { useEffect, useMemo, useState } from "react";
import {
  SCANNER_INDEX_EVENT, SCANNER_INDEX_KEY, isCustomIndexPreferences, readIndexPreferences, saveIndexPreferences, shownIndices,
  type ScannerIndexPreferences,
} from "./scannerIndexPreferences";

/** The scanner's index choice, kept in step across components and tabs. */
export function useScannerIndices() {
  const [preferences, setPreferences] = useState(readIndexPreferences);
  const [customized, setCustomized] = useState(isCustomIndexPreferences);
  const [persisted, setPersisted] = useState(true);
  useEffect(() => {
    const sync = () => { setPreferences(readIndexPreferences()); setCustomized(isCustomIndexPreferences()); };
    const onStorage = (event: StorageEvent) => { if (event.key === SCANNER_INDEX_KEY || event.key === null) sync(); };
    window.addEventListener(SCANNER_INDEX_EVENT, sync);
    window.addEventListener("storage", onStorage);
    return () => { window.removeEventListener(SCANNER_INDEX_EVENT, sync); window.removeEventListener("storage", onStorage); };
  }, []);
  const shown = useMemo(() => shownIndices(preferences), [preferences]);
  const save = (value: ScannerIndexPreferences | null) => setPersisted(saveIndexPreferences(value));
  return { preferences, shown, customized, persisted, save };
}
