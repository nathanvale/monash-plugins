import {
  Action,
  ActionPanel,
  Alert,
  Clipboard,
  confirmAlert,
  Detail,
  Form,
  getPreferenceValues,
  Icon,
  Keyboard,
} from "@raycast/api";
import { useEffect, useRef, useState } from "react";
import { createCliRunner } from "./cli-runner";
import type { Handle, Row } from "./link-check";
import {
  type AddView,
  backToForm,
  confirmAdd,
  discardLinks,
  type Draft,
  failedAdd,
  loadingView,
  recoverAdd,
  type Review,
  reviewAdd,
  reviewRows,
  scopeChoices,
  startAdd,
  writeSummary,
} from "./work-link-add";

type Preferences = Readonly<{ bunPath: string; packageDir: string }>;

function run() {
  return createCliRunner(getPreferenceValues<Preferences>());
}

function Metadata(props: { rows: readonly Row[] }) {
  if (props.rows.length === 0) return null;
  return (
    <Detail.Metadata>
      {props.rows.map((row) => (
        <Detail.Metadata.Label key={row.label} title={row.label} text={row.value} />
      ))}
    </Detail.Metadata>
  );
}

function DiscardAction(props: { handles: readonly Handle[]; onStep: Step }) {
  if (props.handles.length === 0) return null;
  return (
    <Action
      title="Discard Links"
      icon={Icon.Trash}
      style={Action.Style.Destructive}
      shortcut={Keyboard.Shortcut.Common.Remove}
      onAction={() => props.onStep(() => discardLinks(run(), props.handles))}
    />
  );
}

type Step = (next: () => Promise<AddView>) => void;

function DraftForm(props: { draft: Draft; problem: string | null; busy: boolean; onStep: Step }) {
  const { draft, problem, busy, onStep } = props;
  return (
    <Form
      isLoading={busy}
      navigationTitle="Add Work Link"
      actions={
        <ActionPanel>
          <Action.SubmitForm
            title="Review Change"
            icon={Icon.Eye}
            onSubmit={(values: { personal: string; depth: string }) =>
              onStep(() => reviewAdd(run(), draft, { personal: values.personal, pathDepth: Number(values.depth) }))
            }
          />
          <DiscardAction handles={[draft.work]} onStep={onStep} />
        </ActionPanel>
      }
    >
      <Form.Description
        title="Work link"
        text={`Captured from the clipboard. It will open in the Chrome ${draft.profile} profile once the rule is installed. Its query and fragment are never kept.`}
      />
      {problem === null ? null : <Form.Description title="Try again" text={problem} />}
      <Form.Dropdown id="depth" title="Work Scope" defaultValue={String(draft.maxPathDepth)}>
        {scopeChoices(draft).map((choice) => (
          <Form.Dropdown.Item key={choice.depth} value={String(choice.depth)} title={choice.label} />
        ))}
      </Form.Dropdown>
      <Form.TextField
        id="personal"
        title="Personal Example"
        placeholder="https://…"
        info="Paste a page on the same site that should keep opening in your personal profile. It becomes the rule's excluded test example."
      />
    </Form>
  );
}

async function confirmed(review: Review): Promise<boolean> {
  return confirmAlert({
    title: `Add ${review.request.id} to source?`,
    message: writeSummary(review),
    primaryAction: { title: "Add Rule to Source", style: Alert.ActionStyle.Default },
  });
}

function ReviewDetail(props: { review: Review; draft: Draft; onStep: Step }) {
  const { review, draft, onStep } = props;
  const handles = [review.request.work, review.request.neighbour];
  const markdown = [
    `## Add ${review.request.id} to work routing`,
    "The proposed rule matches when its path equals the shown prefix or continues with a slash after it on this host. Check the scope and both excluded examples in the panel.",
    `**This will:** ${writeSummary(review)}`,
  ].join("\n\n");
  return (
    <Detail
      navigationTitle="Add Work Link"
      markdown={markdown}
      metadata={<Metadata rows={reviewRows(review)} />}
      actions={
        <ActionPanel>
          <Action
            title="Add Rule to Source"
            icon={Icon.Plus}
            onAction={() => {
              void confirmed(review).then((yes) => {
                if (yes) onStep(() => confirmAdd(run(), review));
              });
            }}
          />
          <Action
            title="Change Example or Scope"
            icon={Icon.Pencil}
            shortcut={Keyboard.Shortcut.Common.Edit}
            onAction={() => onStep(() => backToForm(run(), draft, handles))}
          />
          <DiscardAction handles={handles} onStep={onStep} />
        </ActionPanel>
      }
    />
  );
}

function NoticeDetail(props: { view: Extract<AddView, { step: "notice" }>; draft: Draft | null; onStep: Step }) {
  const { view, draft, onStep } = props;
  const { notice, handles, offer } = view;
  return (
    <Detail
      navigationTitle="Add Work Link"
      markdown={`## ${notice.title}\n\n${notice.message}\n\n**Next:** ${notice.nextAction}`}
      metadata={<Metadata rows={notice.rows} />}
      actions={
        <ActionPanel>
          {offer === "recover" ? (
            <Action
              title="Recover Interrupted Add"
              icon={Icon.Undo}
              onAction={() => onStep(() => recoverAdd(run(), handles))}
            />
          ) : null}
          {offer === "again" && draft !== null && handles.includes(draft.work) ? (
            <Action
              title="Review Again"
              icon={Icon.ArrowClockwise}
              onAction={() => onStep(() => backToForm(run(), draft, handles))}
            />
          ) : null}
          <DiscardAction handles={handles} onStep={onStep} />
        </ActionPanel>
      }
    />
  );
}

export default function Command() {
  const [view, setView] = useState<AddView>(loadingView);
  const [busy, setBusy] = useState(true);
  const draft = useRef<Draft | null>(null);
  const started = useRef(false);

  const show = (next: AddView) => {
    if (next.step === "form") draft.current = next.draft;
    setView(next);
    setBusy(false);
  };

  useEffect(() => {
    // The clipboard is read once per launch; later steps use the opaque handles.
    if (started.current) return;
    started.current = true;
    // The catch also covers a throw before the journey starts, such as a preference read.
    void Promise.resolve()
      .then(() => startAdd({ readClipboard: () => Clipboard.readText(), run: run() }))
      .catch(() => failedAdd([]))
      .then(show);
  }, []);

  const onStep: Step = (next) => {
    setBusy(true);
    const held = view.step === "notice" ? view.handles : draft.current === null ? [] : [draft.current.work];
    void Promise.resolve()
      .then(next)
      .catch(() => failedAdd(held))
      .then(show);
  };

  if (view.step === "form") {
    return <DraftForm draft={view.draft} problem={view.problem} busy={busy} onStep={onStep} />;
  }
  if (busy || view.step === "loading") return <Detail isLoading navigationTitle="Add Work Link" markdown="" />;
  if (view.step === "review" && draft.current !== null) {
    return <ReviewDetail review={view.review} draft={draft.current} onStep={onStep} />;
  }
  if (view.step === "notice") return <NoticeDetail view={view} draft={draft.current} onStep={onStep} />;
  return <Detail navigationTitle="Add Work Link" markdown="## Add could not finish\n\nRun Add Work Link again." />;
}
