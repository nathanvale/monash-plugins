import { Action, ActionPanel, Clipboard, Detail, getPreferenceValues, Icon, Keyboard } from "@raycast/api";
import { useEffect, useMemo, useRef, useState } from "react";
import { createCliRunner } from "./cli-runner";
import {
  checkCopiedLink,
  discardLink,
  failedView,
  type Handle,
  loadingView,
  rediagnoseLink,
  type ViewModel,
} from "./link-check";

type Preferences = Readonly<{ bunPath: string; packageDir: string }>;

function markdown(view: ViewModel): string {
  return `## ${view.title}\n\n${view.message}\n\n**Next:** ${view.nextAction}`;
}

function HandleActions(props: { handle: Handle; onStep: (step: (handle: Handle) => Promise<ViewModel>) => void }) {
  const { handle, onStep } = props;
  return (
    <ActionPanel>
      <Action.CopyToClipboard title="Copy Handle" content={handle} concealed />
      <Action
        title="Diagnose Again"
        icon={Icon.ArrowClockwise}
        shortcut={Keyboard.Shortcut.Common.Refresh}
        onAction={() => onStep((current) => rediagnoseLink(run(), current))}
      />
      <Action
        title="Discard Link"
        icon={Icon.Trash}
        style={Action.Style.Destructive}
        shortcut={Keyboard.Shortcut.Common.Remove}
        onAction={() => onStep((current) => discardLink(run(), current))}
      />
    </ActionPanel>
  );
}

function run() {
  return createCliRunner(getPreferenceValues<Preferences>());
}

export default function Command() {
  const [view, setView] = useState<ViewModel>(loadingView);
  const [busy, setBusy] = useState(true);
  const started = useRef(false);

  useEffect(() => {
    // The clipboard is read once per launch; later steps use the opaque handle.
    if (started.current) return;
    started.current = true;
    // The journey settles to a view itself; the catch also covers a throw before it starts,
    // such as a preference read.
    void Promise.resolve()
      .then(() => checkCopiedLink({ readClipboard: () => Clipboard.readText(), run: run() }))
      .catch(() => failedView(null))
      .then((next) => {
        setView(next);
        setBusy(false);
      });
  }, []);

  const onStep = useMemo(
    () => (step: (handle: Handle) => Promise<ViewModel>) => {
      if (view.handle === null) return;
      setBusy(true);
      const handle = view.handle;
      void Promise.resolve(handle)
        .then(step)
        .catch(() => failedView(handle))
        .then((next) => {
          setView(next);
          setBusy(false);
        });
    },
    [view.handle],
  );

  return (
    <Detail
      isLoading={busy}
      navigationTitle="Check Copied Link"
      markdown={markdown(view)}
      metadata={
        view.rows.length === 0 ? undefined : (
          <Detail.Metadata>
            {view.rows.map((row) => (
              <Detail.Metadata.Label key={row.label} title={row.label} text={row.value} />
            ))}
          </Detail.Metadata>
        )
      }
      actions={view.handle === null || busy ? undefined : <HandleActions handle={view.handle} onStep={onStep} />}
    />
  );
}
