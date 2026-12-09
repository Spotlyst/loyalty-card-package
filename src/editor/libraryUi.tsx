import { Archive02Icon, CloudUploadIcon, Delete02Icon, MoreHorizontalIcon, PlusSignIcon, Refresh01Icon, Search01Icon, Tick01Icon, UserGroupIcon } from "@hugeicons/core-free-icons";
import { useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { Chip, Icon, IconButton, Menu, Modal, Segmented, Switch, TextInput, cx } from "./ui.js";
import type { MenuItem } from "./ui.js";

export type LoyaltyCardEditorLibraryAsset = {
  id: string;
  name: string;
  category: string;
  status?: "active" | "hidden" | "archived";
  cdnUrl: string;
  width?: number;
  height?: number;
  tags?: string[];
  /** The stamp group this image is one half of; null or missing for a single image. */
  stampGroup?: string | null;
};

export type UploadLibraryAssetHandler = (file: File, meta: { name: string; category: string }) => Promise<LoyaltyCardEditorLibraryAsset>;

/** Who can use a stamp group: every venue, or only the venues listed (the host shows their names). */
export type LoyaltyCardEditorStampGroupAccess = { visibility: "everyone" | "venues"; venues: Array<{ id: string; name: string }> };

/** A Library stamp group: an empty and a filled stamp uploaded and applied together. */
export type LoyaltyCardEditorStampGroup = {
  id: string;
  name: string;
  status?: "active" | "hidden" | "archived";
  emptyAsset: LoyaltyCardEditorLibraryAsset;
  filledAsset: LoyaltyCardEditorLibraryAsset;
  visibility?: "everyone" | "venues";
  /** Only the Admin-Panel knows them; venue editors get no list. */
  venues?: Array<{ id: string; name: string }>;
};

export type UploadStampGroupHandler = (files: { empty: File; filled: File }, meta: { name: string; access: LoyaltyCardEditorStampGroupAccess }) => Promise<LoyaltyCardEditorStampGroup>;

export type StampGroupVenueOption = { id: string; name: string; detail?: string };

/** The host's venue search for "Who can use it" (an empty query lists the first venues). */
export type SearchStampGroupVenues = (query: string) => Promise<StampGroupVenueOption[]>;

export type LibraryKind = "stamps" | "icons" | "patterns";
export type StampTarget = "empty" | "filled";

const KIND_CATEGORIES: Record<LibraryKind, string[]> = {
  stamps: ["stamp_empty", "stamp_filled"],
  icons: ["icon", "sticker", "badge"],
  patterns: ["pattern", "floral", "decorative", "border", "frame", "background"],
};

const KIND_LABELS: Record<LibraryKind, string> = { stamps: "Stamps", icons: "Icons", patterns: "Patterns" };

function AssetTile({ asset, active, onSelect, onArchive, onRestore, onDelete }: { asset: LoyaltyCardEditorLibraryAsset; active: boolean; onSelect: (asset: LoyaltyCardEditorLibraryAsset) => void; onArchive?: (id: string) => Promise<void>; onRestore?: (id: string) => Promise<void>; onDelete?: (id: string) => Promise<void> }) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const archived = asset.status === "archived";
  const run = async (action: (id: string) => Promise<void>, failure: string) => {
    setBusy(true);
    setError(null);
    try {
      await action(asset.id);
    } catch (actionError) {
      setError(actionError instanceof Error && actionError.message ? actionError.message : failure);
    } finally {
      setBusy(false);
    }
  };
  const items: MenuItem[] = [
    ...(onArchive && !archived ? [{ id: "archive", label: "Archive", icon: Archive02Icon, disabled: busy, onSelect: () => void run(onArchive, "Couldn't archive it. Try again.") }] : []),
    ...(onRestore && archived ? [{ id: "restore", label: "Restore", icon: Refresh01Icon, disabled: busy, onSelect: () => void run(onRestore, "Couldn't restore it. Try again.") }] : []),
    ...(onDelete ? [{ id: "delete", label: "Delete for good", icon: Delete02Icon, danger: true, disabled: busy, onSelect: () => {
      if (typeof window !== "undefined" && !window.confirm(`Delete “${asset.name}” from the library for good? Cards that already use it keep rendering.`)) return;
      void run(onDelete, "Couldn't delete it. Try again.");
    } }] : []),
  ];
  return (
    <div className={cx("lce-asset", active && "lce-asset--active", archived && "lce-asset--archived")}>
      <button type="button" className="lce-asset__button" title={asset.name} aria-label={archived ? `${asset.name} (archived)` : `Use ${asset.name}`} aria-pressed={active} disabled={archived || busy} onClick={() => onSelect(asset)}>
        <img src={asset.cdnUrl} alt="" loading="lazy" />
      </button>
      {items.length ? (
        <span className="lce-asset__more lce-menu-anchor">
          <IconButton icon={MoreHorizontalIcon} label={`More for ${asset.name}`} size="sm" variant="soft" onClick={() => setMenuOpen((open) => !open)} />
          {menuOpen ? <Menu label={`${asset.name} actions`} items={items} onClose={() => setMenuOpen(false)} /> : null}
        </span>
      ) : null}
      {error ? <span className="lce-asset__error" role="alert" title={error}>{error}</span> : null}
    </div>
  );
}

const UPLOAD_CATEGORIES = [
  { value: "stamp_empty", label: "Empty stamp" },
  { value: "stamp_filled", label: "Filled stamp" },
  { value: "icon", label: "Icon" },
  { value: "pattern", label: "Pattern" },
] as const;

// With stamp groups (the host passes onUploadGroup) a stamp is uploaded as its empty and filled image together.
const GROUP_UPLOAD_KINDS = [
  { value: "stamp", label: "Stamp" },
  { value: "icon", label: "Icon" },
  { value: "pattern", label: "Pattern" },
] as const;
type GroupUploadKind = (typeof GROUP_UPLOAD_KINDS)[number]["value"];

const EVERYONE: LoyaltyCardEditorStampGroupAccess = { visibility: "everyone", venues: [] };

/** Everyone (the default), or selected venues picked from the host's venue search. */
function StampGroupAccessField({ value, onChange, searchVenues }: { value: LoyaltyCardEditorStampGroupAccess; onChange: (access: LoyaltyCardEditorStampGroupAccess) => void; searchVenues: SearchStampGroupVenues }) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<StampGroupVenueOption[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const searchRef = useRef(searchVenues);
  searchRef.current = searchVenues;
  const choosing = value.visibility === "venues";

  useEffect(() => {
    if (!choosing) return;
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      setLoading(true);
      setError(null);
      try {
        const found = await searchRef.current(query.trim());
        if (!cancelled) setResults(found);
      } catch {
        if (!cancelled) setError("Couldn't load venues. Try again.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    }, 200);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [query, choosing]);

  const selectedIds = new Set(value.venues.map((venue) => venue.id));
  const toggle = (venue: StampGroupVenueOption) => onChange({
    ...value,
    venues: selectedIds.has(venue.id) ? value.venues.filter((item) => item.id !== venue.id) : [...value.venues, { id: venue.id, name: venue.name }],
  });

  return (
    <div className="lce-access">
      <Segmented label="Who can use it" value={value.visibility} options={[{ value: "everyone", label: "Everyone" }, { value: "venues", label: "Selected venues" }]} onChange={(visibility) => onChange({ ...value, visibility })} />
      {choosing ? (
        <>
          {value.venues.length ? (
            <div className="lce-chip-row lce-chip-row--wrap" aria-label="Selected venues">
              {value.venues.map((venue) => <Chip key={venue.id} onRemove={() => toggle(venue)} removeLabel={`Remove ${venue.name}`}>{venue.name}</Chip>)}
            </div>
          ) : <p className="lce-hint">Only the venues you pick can use this stamp.</p>}
          <label className="lce-search">
            <Icon icon={Search01Icon} size={16} />
            <input value={query} placeholder="Search venues" aria-label="Search venues" onChange={(event) => setQuery(event.target.value)} />
          </label>
          <div className="lce-access__results" role="listbox" aria-multiselectable="true" aria-label="Venues" aria-busy={loading}>
            {results.map((venue) => {
              const selected = selectedIds.has(venue.id);
              return (
                <button key={venue.id} type="button" role="option" aria-selected={selected} className={cx("lce-access__venue", selected && "lce-access__venue--selected")} onClick={() => toggle(venue)}>
                  <span>
                    <strong>{venue.name}</strong>
                    {venue.detail ? <small>{venue.detail}</small> : null}
                  </span>
                  {selected ? <Icon icon={Tick01Icon} size={16} /> : null}
                </button>
              );
            })}
            {!loading && !results.length && !error ? <p className="lce-empty">{query.trim() ? `No venues match “${query.trim()}”.` : "No venues yet."}</p> : null}
          </div>
          {error ? <p className="lce-error" role="alert">{error}</p> : null}
        </>
      ) : <p className="lce-hint">Every venue can use this stamp.</p>}
    </div>
  );
}

const accessProblem = (access: LoyaltyCardEditorStampGroupAccess) => (access.visibility === "venues" && !access.venues.length ? "Pick at least one venue, or let everyone use it." : null);

function useObjectUrl(file: File | null) {
  const [url, setUrl] = useState("");
  useEffect(() => {
    if (!file) {
      setUrl("");
      return;
    }
    const next = URL.createObjectURL(file);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [file]);
  return url;
}

function ImagePicker({ label, file, onChange, disabled, hint }: { label: string; file: File | null; onChange: (file: File | null) => void; disabled?: boolean; hint?: string }) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const previewUrl = useObjectUrl(file);
  return (
    <>
      <input ref={inputRef} className="lce-file-input" type="file" accept="image/svg+xml,image/png,image/jpeg,image/webp" aria-label={label} onChange={(event) => {
        // Some browsers report a cancelled chooser as "no file": keep the image already chosen.
        const next = event.target.files?.[0];
        if (next) onChange(next);
        event.target.value = "";
      }} />
      <button type="button" className="lce-dropzone" disabled={disabled} onClick={() => inputRef.current?.click()}>
        {previewUrl ? <img src={previewUrl} alt="" /> : <Icon icon={CloudUploadIcon} size={22} />}
        <strong>{file ? file.name : label}</strong>
        {hint ? <small>{hint}</small> : null}
      </button>
    </>
  );
}

const fileBaseName = (file: File) => file.name.replace(/\.[^.]+$/, "").replace(/[-_ ]+(empty|filled)$/i, "").replace(/[-_]+/g, " ").trim();

export function AssetUploadDialog({ onUpload, onUploadGroup, searchVenues, onClose, defaultCategory = "stamp_empty" }: { onUpload?: UploadLibraryAssetHandler; onUploadGroup?: UploadStampGroupHandler; searchVenues?: SearchStampGroupVenues; onClose: () => void; defaultCategory?: string }) {
  const groups = Boolean(onUploadGroup);
  const kinds = GROUP_UPLOAD_KINDS.filter((item) => (item.value === "stamp" ? Boolean(onUploadGroup) : Boolean(onUpload)));
  const [name, setName] = useState("");
  const [category, setCategory] = useState<string>(UPLOAD_CATEGORIES.some((item) => item.value === defaultCategory) ? defaultCategory : "stamp_empty");
  const [groupKind, setGroupKind] = useState<GroupUploadKind>(defaultCategory.startsWith("stamp") || !onUpload ? "stamp" : defaultCategory === "icon" ? "icon" : "pattern");
  const [file, setFile] = useState<File | null>(null);
  const [emptyFile, setEmptyFile] = useState<File | null>(null);
  const [filledFile, setFilledFile] = useState<File | null>(null);
  const [access, setAccess] = useState<LoyaltyCardEditorStampGroupAccess>(EVERYONE);
  const [isUploading, setIsUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const stampPair = groups && groupKind === "stamp";
  const ready = stampPair ? Boolean(emptyFile && filledFile) : Boolean(file);

  const handleUpload = async () => {
    if (!ready) {
      setError(stampPair ? "Choose both the empty and the filled stamp." : "Choose an image first.");
      return;
    }
    const problem = stampPair ? accessProblem(access) : null;
    if (problem) {
      setError(problem);
      return;
    }
    setIsUploading(true);
    setError(null);
    try {
      if (stampPair && onUploadGroup && emptyFile && filledFile) {
        await onUploadGroup({ empty: emptyFile, filled: filledFile }, { name: name.trim() || fileBaseName(emptyFile) || "Stamp", access });
      } else if (file && onUpload) {
        await onUpload(file, { name: name.trim() || file.name.replace(/\.[^.]+$/, ""), category: groups ? groupKind : category });
      }
      onClose();
    } catch (uploadError) {
      setError(uploadError instanceof Error && uploadError.message ? uploadError.message : "Upload failed.");
    } finally {
      setIsUploading(false);
    }
  };

  const pickFile = (setter: (file: File | null) => void) => (next: File | null) => {
    setter(next);
    setError(null);
  };

  return (
    <Modal
      title={stampPair ? "Upload a stamp" : "Upload images"}
      subtitle={stampPair ? "An empty and a filled stamp: safe SVGs, or square PNG, JPG or WebP images of at least 512 × 512 px." : "A safe SVG, or a square PNG, JPG or WebP of at least 512 × 512 px."}
      busy={isUploading}
      onClose={onClose}
      footer={(
        <>
          <button type="button" className="lce-button" disabled={isUploading} onClick={onClose}>Cancel</button>
          <button type="button" className="lce-button lce-button--ink" disabled={isUploading || !ready} onClick={handleUpload}>{isUploading ? "Uploading…" : "Upload"}</button>
        </>
      )}
    >
      {groups && kinds.length > 1 ? (
        <div className="lce-field">
          <span className="lce-field__label">Use it as</span>
          <Segmented label="Image kind" value={groupKind} options={kinds.map((item) => ({ value: item.value, label: item.label }))} onChange={(next) => {
            setGroupKind(next);
            setError(null);
          }} />
        </div>
      ) : null}
      {stampPair ? (
        <div className="lce-image-pair">
          <ImagePicker label="Empty stamp" hint="Before it's collected" file={emptyFile} disabled={isUploading} onChange={pickFile(setEmptyFile)} />
          <ImagePicker label="Filled stamp" hint="Once it's collected" file={filledFile} disabled={isUploading} onChange={pickFile(setFilledFile)} />
        </div>
      ) : (
        <ImagePicker label="Choose an image" hint="It uploads only when you click Upload." file={file} disabled={isUploading} onChange={pickFile(setFile)} />
      )}
      <TextInput label="Name" value={name} placeholder={stampPair ? "For example Coffee cups" : "Optional"} onChange={setName} />
      {groups ? null : (
        <div className="lce-field">
          <span className="lce-field__label">Use it as</span>
          <Segmented label="Image kind" value={category} options={UPLOAD_CATEGORIES.map((item) => ({ value: item.value, label: item.label }))} onChange={setCategory} className="lce-segmented--wrap" />
        </div>
      )}
      {stampPair && searchVenues ? (
        <div className="lce-field">
          <span className="lce-field__label">Who can use it</span>
          <StampGroupAccessField value={access} onChange={(next) => {
            setAccess(next);
            setError(null);
          }} searchVenues={searchVenues} />
        </div>
      ) : null}
      {error ? <p className="lce-error" role="alert">{error}</p> : null}
    </Modal>
  );
}

function StampGroupAccessDialog({ group, searchVenues, onSave, onClose }: { group: LoyaltyCardEditorStampGroup; searchVenues: SearchStampGroupVenues; onSave: (groupId: string, access: LoyaltyCardEditorStampGroupAccess) => Promise<void>; onClose: () => void }) {
  const [access, setAccess] = useState<LoyaltyCardEditorStampGroupAccess>({ visibility: group.visibility || "everyone", venues: group.venues || [] });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    const problem = accessProblem(access);
    if (problem) {
      setError(problem);
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await onSave(group.id, access);
      onClose();
    } catch (saveError) {
      setError(saveError instanceof Error && saveError.message ? saveError.message : "Couldn't save. Try again.");
    } finally {
      setSaving(false);
    }
  };
  return (
    <Modal
      title="Who can use it"
      subtitle={group.name}
      busy={saving}
      onClose={onClose}
      footer={(
        <>
          <button type="button" className="lce-button" disabled={saving} onClick={onClose}>Cancel</button>
          <button type="button" className="lce-button lce-button--ink" disabled={saving} onClick={save}>{saving ? "Saving…" : "Save"}</button>
        </>
      )}
    >
      <StampGroupAccessField value={access} onChange={(next) => {
        setAccess(next);
        setError(null);
      }} searchVenues={searchVenues} />
      {error ? <p className="lce-error" role="alert">{error}</p> : null}
    </Modal>
  );
}

// Only hosts that know the venue list (the Admin-Panel) show the chip; venue editors see none.
export function stampGroupAccessLabel(group: LoyaltyCardEditorStampGroup) {
  if (group.visibility !== "venues" || !group.venues) return null;
  return `Private · ${group.venues.length} venue${group.venues.length === 1 ? "" : "s"}`;
}

function StampGroupTile({ group, active, onSelect, onArchive, onRestore, onDelete, onEditAccess }: { group: LoyaltyCardEditorStampGroup; active: boolean; onSelect: () => void; onArchive?: (id: string) => Promise<void>; onRestore?: (id: string) => Promise<void>; onDelete?: (id: string) => Promise<void>; onEditAccess?: () => void }) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const archived = group.status === "archived";
  const run = async (action: (id: string) => Promise<void>, failure: string) => {
    setBusy(true);
    setError(null);
    try {
      await action(group.id);
    } catch (actionError) {
      setError(actionError instanceof Error && actionError.message ? actionError.message : failure);
    } finally {
      setBusy(false);
    }
  };
  const items: MenuItem[] = [
    ...(onEditAccess && !archived ? [{ id: "access", label: "Who can use it…", icon: UserGroupIcon, disabled: busy, onSelect: onEditAccess }] : []),
    ...(onArchive && !archived ? [{ id: "archive", label: "Archive", icon: Archive02Icon, disabled: busy, onSelect: () => void run(onArchive, "Couldn't archive it. Try again.") }] : []),
    ...(onRestore && archived ? [{ id: "restore", label: "Restore", icon: Refresh01Icon, disabled: busy, onSelect: () => void run(onRestore, "Couldn't restore it. Try again.") }] : []),
    ...(onDelete ? [{ id: "delete", label: "Delete for good", icon: Delete02Icon, danger: true, disabled: busy, onSelect: () => {
      if (typeof window !== "undefined" && !window.confirm(`Delete the “${group.name}” stamp for good? Both images leave the library. Cards that already use them keep rendering.`)) return;
      void run(onDelete, "Couldn't delete it. Try again.");
    } }] : []),
  ];
  const accessLabel = stampGroupAccessLabel(group);
  return (
    <div className={cx("lce-stamp-group", active && "lce-stamp-group--active", archived && "lce-stamp-group--archived")}>
      <button type="button" className="lce-stamp-group__button" title={group.name} aria-label={archived ? `${group.name} (archived)` : `Use ${group.name}, empty and filled`} aria-pressed={active} disabled={archived || busy} onClick={onSelect}>
        <span className="lce-stamp-group__pair">
          <img src={group.emptyAsset.cdnUrl} alt="" loading="lazy" />
          <img src={group.filledAsset.cdnUrl} alt="" loading="lazy" />
        </span>
        <span className="lce-stamp-group__name">{group.name}</span>
        {accessLabel ? <span className="lce-stamp-group__chip">{accessLabel}</span> : null}
      </button>
      {items.length ? (
        <span className="lce-asset__more lce-menu-anchor">
          <IconButton icon={MoreHorizontalIcon} label={`More for ${group.name}`} size="sm" variant="soft" onClick={() => setMenuOpen((open) => !open)} />
          {menuOpen ? <Menu label={`${group.name} actions`} items={items} onClose={() => setMenuOpen(false)} /> : null}
        </span>
      ) : null}
      {error ? <span className="lce-asset__error" role="alert" title={error}>{error}</span> : null}
    </div>
  );
}

type LibraryPanelProps = {
  assets: LoyaltyCardEditorLibraryAsset[];
  target: StampTarget;
  onTargetChange: (target: StampTarget) => void;
  stampMode: boolean;
  activeUrls: string[];
  onPick: (asset: LoyaltyCardEditorLibraryAsset, kind: LibraryKind) => void;
  onUpload?: UploadLibraryAssetHandler;
  onArchive?: (id: string) => Promise<void>;
  onRestore?: (id: string) => Promise<void>;
  onDelete?: (id: string) => Promise<void>;
  fontsSection: ReactNode;
  /** Stamp groups (empty + filled). Passing them (even an empty list) turns on the group view. */
  stampGroups?: LoyaltyCardEditorStampGroup[];
  activeGroupIds?: string[];
  pickSeparately?: boolean;
  onPickSeparatelyChange?: (value: boolean) => void;
  onPickGroup?: (group: LoyaltyCardEditorStampGroup) => void;
  onUploadGroup?: UploadStampGroupHandler;
  onArchiveGroup?: (id: string) => Promise<void>;
  onRestoreGroup?: (id: string) => Promise<void>;
  onDeleteGroup?: (id: string) => Promise<void>;
  onUpdateGroupAccess?: (id: string, access: LoyaltyCardEditorStampGroupAccess) => Promise<void>;
  searchVenues?: SearchStampGroupVenues;
  /** The stamp grid in question is locked, so stamps can't be applied until it's unlocked. */
  stampGridLocked?: boolean;
};

export function LibraryPanel({ assets, target, onTargetChange, stampMode, activeUrls, onPick, onUpload, onArchive, onRestore, onDelete, fontsSection, stampGroups, activeGroupIds = [], pickSeparately = false, onPickSeparatelyChange, onPickGroup, onUploadGroup, onArchiveGroup, onRestoreGroup, onDeleteGroup, onUpdateGroupAccess, searchVenues, stampGridLocked = false }: LibraryPanelProps) {
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState<LibraryKind>("stamps");
  const [showArchived, setShowArchived] = useState(false);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [accessGroupId, setAccessGroupId] = useState<string | null>(null);
  const normalizedQuery = query.trim().toLowerCase();
  // Until the first group exists (right after rollout) the single stamps show as before.
  const hasGroups = Boolean(stampGroups && stampGroups.length > 0);
  // Group view: one tile per empty + filled pair. "Pick separately" shows every stamp image on its own, as before groups.
  const groupView = kind === "stamps" && hasGroups && !pickSeparately;
  const groupNames = useMemo(() => new Map((stampGroups || []).map((group) => [group.id, group.name])), [stampGroups]);
  const kindAssets = useMemo(() => assets.filter((asset) => KIND_CATEGORIES[kind].includes(asset.category)), [assets, kind]);
  const archivedCount = groupView ? (stampGroups || []).filter((group) => group.status === "archived").length : kindAssets.filter((asset) => asset.status === "archived").length;
  const visibleAssets = useMemo(() => {
    const matching = kindAssets
      .filter((asset) => (showArchived ? asset.status === "archived" : asset.status !== "archived"))
      .filter((asset) => !normalizedQuery || asset.name.toLowerCase().includes(normalizedQuery) || (asset.tags || []).some((tag) => tag.toLowerCase().includes(normalizedQuery)));
    if (kind !== "stamps") return matching;
    const preferred = target === "empty" ? "stamp_empty" : "stamp_filled";
    return [...matching].sort((a, b) => Number(b.category === preferred) - Number(a.category === preferred));
  }, [kindAssets, showArchived, normalizedQuery, kind, target]);
  const visibleGroups = useMemo(() => (stampGroups || [])
    .filter((group) => (showArchived ? group.status === "archived" : group.status !== "archived"))
    .filter((group) => !normalizedQuery || group.name.toLowerCase().includes(normalizedQuery)), [stampGroups, showArchived, normalizedQuery]);
  const accessGroup = accessGroupId ? (stampGroups || []).find((group) => group.id === accessGroupId) || null : null;
  const panelRef = useRef<HTMLDivElement | null>(null);
  const closeAccessDialog = () => {
    const name = accessGroup?.name;
    setAccessGroupId(null);
    // The menu item that opened it is gone, so put keyboard focus back on the group's "…" button.
    if (name) window.requestAnimationFrame(() => Array.from(panelRef.current?.querySelectorAll<HTMLButtonElement>("button") || []).find((button) => button.getAttribute("aria-label") === `More for ${name}`)?.focus());
  };

  useEffect(() => {
    if (archivedCount === 0) setShowArchived(false);
  }, [archivedCount]);

  const usesStampTarget = stampMode && !groupView && (kind === "stamps" || kind === "icons");
  const emptyText = showArchived ? "Nothing archived here." : normalizedQuery ? `No images match “${query}”.` : `No ${KIND_LABELS[kind].toLowerCase()} yet.`;

  return (
    <div ref={panelRef} className="lce-panel-body">
      <label className="lce-search">
        <Icon icon={Search01Icon} size={16} />
        <input value={query} placeholder="Search images" aria-label="Search images" onChange={(event) => setQuery(event.target.value)} />
      </label>
      <div className="lce-chip-row lce-chip-row--wrap" role="radiogroup" aria-label="Image kind">
        {(Object.keys(KIND_LABELS) as LibraryKind[]).map((item) => (
          <button key={item} type="button" role="radio" aria-checked={kind === item} className={cx("lce-filter-chip", kind === item && "lce-filter-chip--active")} onClick={() => setKind(item)}>{KIND_LABELS[item]}</button>
        ))}
        {archivedCount > 0 ? <button type="button" aria-pressed={showArchived} className={cx("lce-filter-chip", "lce-filter-chip--quiet", showArchived && "lce-filter-chip--active")} onClick={() => setShowArchived((current) => !current)}>Archived · {archivedCount}</button> : null}
      </div>
      {kind === "stamps" && hasGroups && onPickSeparatelyChange ? (
        <Switch label="Pick empty and filled separately" checked={pickSeparately} onChange={onPickSeparatelyChange} />
      ) : null}
      {usesStampTarget ? (
        <div className="lce-target-box">
          <span>Click an image to use it as the</span>
          <Segmented label="Use the image as" value={target} options={[{ value: "empty", label: "Empty stamp" }, { value: "filled", label: "Filled stamp" }]} onChange={onTargetChange} />
        </div>
      ) : (
        <p className="lce-hint">{kind === "stamps" ? (stampMode ? "Click a stamp to use its empty and filled image." : stampGridLocked ? "Unlock the stamp grid to change its stamps." : "Select a stamp grid on the back of the card to use these as stamps.") : "Click an image to add it to the card."}</p>
      )}
      {groupView ? (
        visibleGroups.length ? (
          <div className="lce-stamp-group-grid">
            {visibleGroups.map((group) => (
              <StampGroupTile
                key={group.id}
                group={group}
                active={activeGroupIds.includes(group.id)}
                onSelect={() => onPickGroup?.(group)}
                onArchive={onArchiveGroup}
                onRestore={onRestoreGroup}
                onDelete={onDeleteGroup}
                onEditAccess={onUpdateGroupAccess && searchVenues ? () => setAccessGroupId(group.id) : undefined}
              />
            ))}
          </div>
        ) : (
          <p className="lce-empty">{showArchived ? "Nothing archived here." : normalizedQuery ? `No stamps match “${query}”.` : "No stamps yet."}</p>
        )
      ) : visibleAssets.length ? (
        <div className="lce-asset-grid">
          {/* One half of a stamp group is changed through its group, so its tile has no menu. */}
          {visibleAssets.map((asset) => {
            const groupName = asset.stampGroup ? groupNames.get(asset.stampGroup) : undefined;
            const shown = groupName ? { ...asset, name: `${groupName} · ${asset.category === "stamp_empty" ? "empty" : "filled"}` } : asset;
            return <AssetTile key={asset.id} asset={shown} active={activeUrls.includes(asset.cdnUrl)} onSelect={() => onPick(asset, kind)} onArchive={asset.stampGroup ? undefined : onArchive} onRestore={asset.stampGroup ? undefined : onRestore} onDelete={asset.stampGroup ? undefined : onDelete} />;
          })}
        </div>
      ) : (
        <p className="lce-empty">{emptyText}</p>
      )}
      {onUpload || onUploadGroup ? (
        <button type="button" className="lce-button lce-button--block" onClick={() => setUploadOpen(true)}><Icon icon={CloudUploadIcon} size={17} />Upload images</button>
      ) : null}
      {fontsSection}
      {uploadOpen ? (
        <AssetUploadDialog
          onUpload={onUpload}
          onUploadGroup={onUploadGroup}
          searchVenues={searchVenues}
          defaultCategory={kind === "stamps" ? (target === "empty" ? "stamp_empty" : "stamp_filled") : kind === "icons" ? "icon" : "pattern"}
          onClose={() => setUploadOpen(false)}
        />
      ) : null}
      {accessGroup && onUpdateGroupAccess && searchVenues ? <StampGroupAccessDialog group={accessGroup} searchVenues={searchVenues} onSave={onUpdateGroupAccess} onClose={closeAccessDialog} /> : null}
    </div>
  );
}

export function LibraryFontsSection({ children, onUpload }: { children: ReactNode; onUpload?: () => void }) {
  return (
    <div className="lce-library-fonts">
      <div className="lce-section__header">
        <span className="lce-section__label">Uploaded fonts</span>
        {onUpload ? <button type="button" className="lce-link-button" onClick={onUpload}><Icon icon={PlusSignIcon} size={14} />Upload</button> : null}
      </div>
      {children}
    </div>
  );
}
