import { useState } from "react";
import { Button, Field, Input, Stack } from "@earendil-works/elanor-react";
import {
  defineFacet,
  Translations,
  type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import {
  McpServerKind,
  type McpServerId,
} from "@earendil-works/pi-roam/v1/mcp";
import {
  ActionRow,
  ConfirmSheet,
  ErrorLine,
  PublicIcon,
  RowHeading,
  RowList,
  RowNote,
  SwitchRow,
  thingPage,
  type ThingSettingsProps,
  useAction,
  useManagedThings,
  useMessages,
  useThing,
  useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import { Account, messages } from "./contract.ts";
import { services, validKey } from "./services.ts";

const READ = ["summary"] as const;
const STATUS = ["status", "tools"] as const;
const NONE = [] as const;
const FILTER = { kind: McpServerKind };
function Connection({
  workspace,
  id,
}: {
  workspace: WorkspaceId;
  id: McpServerId;
}) {
  const hold = useThing(McpServerKind, workspace, id, STATUS);
  const ready = hold.kind === "ready" ? hold.held : undefined;
  const action = useAction(ready);
  const { t } = useMessages(messages);
  if (!ready) return null;
  const { status, tools } = ready.data;
  const configure = ready.can.configure;
  return (
    <>
      <RowNote>
        {status.kind === "connected"
          ? t("connected", tools.length)
          : t(status.kind)}
      </RowNote>
      {configure && (
        <RowList>
          <ActionRow
            label={t("test")}
            disabled={action.pending}
            onChoose={() => void action.run((ctx) => configure.reconnect(ctx))}
          />
        </RowList>
      )}
      <ErrorLine text={action.error} />
    </>
  );
}

function Settings({
  held,
  workspace,
  readOnly,
}: ThingSettingsProps<typeof Account, typeof READ>) {
  const { t } = useMessages(messages);
  const [draft, setDraft] = useState("");
  const [confirm, setConfirm] = useState(false);
  const action = useAction(held);
  const edit = readOnly ? undefined : held.can.edit;
  const state = held.data.summary;
  const listing = useManagedThings(workspace, FILTER);
  const place = useWorkspace(workspace, NONE);
  const hide = place.kind === "ready" ? place.held.can.hide : undefined;
  const local = useAction(hide);
  const save = async () => {
    if (!edit || action.pending || !validKey(draft.trim())) return;
    const key = draft.trim();
    setDraft("");
    await action.run((ctx) => edit.save({ key }, ctx));
  };
  return (
    <Stack align="stretch" gap="small">
      <RowNote>{state.saved ? t("saved") : t("missing")}</RowNote>
      {edit && (
        <>
          <Field.Root>
            <Field.Label>{t("key")}</Field.Label>
            <Input
              type="password"
              autoComplete="new-password"
              value={draft}
              disabled={action.pending}
              onValueChange={setDraft}
            />
          </Field.Root>
          {draft && !validKey(draft.trim()) && (
            <RowNote>{t("invalid")}</RowNote>
          )}
          <Button
            hierarchy="secondary"
            disabled={action.pending || !validKey(draft.trim())}
            onClick={() => void save()}
          >
            {state.saved ? t("replace") : t("save")}
          </Button>
          {state.saved && (
            <RowList>
              <ActionRow
                label={t("remove")}
                onChoose={() => setConfirm(true)}
                disabled={action.pending}
              />
            </RowList>
          )}
          {confirm && (
            <ConfirmSheet
              title={t("confirm")}
              text={t("warning")}
              act={t("remove")}
              onClose={() => setConfirm(false)}
              onConfirm={async (ctx) => {
                await edit.disconnect(ctx);
                setDraft("");
                setConfirm(false);
              }}
            />
          )}
        </>
      )}
      <RowHeading>{t("services")}</RowHeading>
      <RowNote>{readOnly ? t("local") : t("global")}</RowNote>
      {!edit && !services.some((s) => state[s]) && (
        <RowNote>{t("none")}</RowNote>
      )}
      {services.map((service) => {
        const id = state[service];
        const row =
          listing.kind === "ready"
            ? listing.rows.find((r) => r.thing === id)
            : undefined;
        if (!edit && !row) return null;
        const canHide = readOnly && hide && row?.from != null && row.places;
        return (
          <Stack key={service} gap="xxSmall" align="stretch">
            <RowList>
              <SwitchRow
                label={t(service)}
                checked={edit ? !!id : !!row && !row.hidden}
                description={
                  readOnly && row
                    ? row.hidden
                      ? t("hidden")
                      : row.from
                        ? t("inherited")
                        : t("here")
                    : undefined
                }
                disabled={
                  action.pending ||
                  local.pending ||
                  (edit ? !state.saved && !id : !canHide)
                }
                onChange={
                  edit
                    ? (on) =>
                        action.run((ctx) => edit.toggle({ service, on }, ctx))
                    : canHide
                      ? (shown) =>
                          local.run((ctx) =>
                            hide.hideThing({ thing: row.thing, shown }, ctx),
                          )
                      : undefined
                }
              />
            </RowList>
            {id && row?.letIn && !row.hidden && (
              <Connection workspace={workspace} id={id} />
            )}
          </Stack>
        );
      })}
      {edit && services.some((s) => state[s]) && (
        <RowNote>{t("check")}</RowNote>
      )}
      <ErrorLine text={action.error ?? local.error} />
    </Stack>
  );
}
export default defineFacet((_host, self) => {
  self.contribute(Translations, messages.translations);
  thingPage(self, Account, {
    title: messages.message("title"),
    icon: PublicIcon,
    views: [],
    configuration: true,
    settings: { component: Settings, read: READ },
  });
});
