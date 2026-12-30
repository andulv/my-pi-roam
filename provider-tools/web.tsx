import { useState } from "react";
import type { IdOf } from "@earendil-works/pi-roam/v1";
import { ActionRow, ConfirmSheet, RowHeading, RowNote, overrideStateOf, useLinks, useManagedThings, useMessages, useNames, useThing, useWorkspace, type ThingSettingsProps } from "@earendil-works/pi-roam/v1/web";
import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { CheckRow, DescriptionIcon } from "@earendil-works/pi-roam/v1/web";
import { switchesPage } from "@earendil-works/pi-roam/v1/web/harness";
import { Kind, messages, names } from "./contract.ts";

export default defineFacet((_host, self) => {
  self.contribute(Translations, messages.translations);
  switchesPage(self, Kind, {
    more: OverrideDetails,
    makeRow: CheckRow, title: messages.message("title"), icon: DescriptionIcon,
    switches: names, note: messages.message("note"), hiddenLine: messages.message("hidden"),
    labels: {
      search: { label: messages.message("search") },
      anthropic: { label: messages.message("anthropic") },
      codex: { label: messages.message("codex") },
    },
  });
});

const INFO = ["info"] as const;
const OFF = ["disabled"] as const;
const FILTER = { kind: Kind };
const NONE = [] as const;

function OverrideDetails({ workspace, thing, readOnly, kept }: ThingSettingsProps) {
  const listing = useManagedThings(workspace, FILTER);
  const place = useWorkspace(workspace, NONE);
  const move = place.kind === "ready" ? place.held.can.move : undefined;
  const state = overrideStateOf(listing.kind === "ready" ? listing.rows : [], Kind.name, [], {
    move: !!move, hide: false,
  });
  const parent = state.after;
  const origin = useWorkspace(parent?.from ?? undefined, INFO);
  const inherited = useThing(Kind, workspace, parent?.thing as IdOf<typeof Kind> | undefined, OFF);
  const names = useNames();
  const links = useLinks();
  const { t } = useMessages(messages);
  const [confirming, setConfirming] = useState(false);
  if (!state.here || state.mine?.thing !== thing || !parent) return null;
  const info = origin.kind === "ready" ? origin.held.data.info : undefined;
  const source = info?.present ? t("source", names.place(info.kind, info.name)) : t("fallback");
  const off = inherited.kind === "ready" ? inherited.held.data.disabled : undefined;
  const value = (key: "search" | "codex" | "anthropic" | "manage") => off?.includes(key) ? t("off") : t("on");
  const canReset = !readOnly && kept === null && state.useAbove && move;
  return <>
    <RowHeading>{t("overridden")}</RowHeading>
    <RowNote>{source}</RowNote>
    {off && <RowNote>{t("preview", value("search"), value("codex"), value("anthropic"), value("manage"))}</RowNote>}
    {canReset && <ActionRow label={t("reset")} onChoose={() => setConfirming(true)} />}
    {canReset && confirming && <ConfirmSheet
      title={t("confirm")} text={`${t("detail")} ${source}`} act={t("reset")}
      onClose={() => setConfirming(false)}
      onConfirm={async ctx => {
        await move.removeThing({ thing }, ctx);
        if (!ctx.abortSignal?.aborted) links.open({ kind: "workspace", workspace }, { kind: "settings" });
      }}
    />}
  </>;
}
