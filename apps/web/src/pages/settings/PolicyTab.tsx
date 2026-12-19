import { useState } from 'react';
import { Button, Field, Input, Select, Textarea } from '@/ui/primitives.tsx';
import { Panel, useLanguagePatch, type TabProps } from './shared.tsx';

export function PolicyTab({ language }: TabProps) {
  const patch = useLanguagePatch(language);
  const policy = language.selection_policy;
  const [mode, setMode] = useState(policy.mode);
  const [minNet, setMinNet] = useState(String(policy.minNet));
  const [margin, setMargin] = useState(String(policy.margin));
  return (
    <Panel
      title="Winner selection"
      description="How a variant becomes the selected translation. Maintainers can always override a single string by selecting or locking a variant."
    >
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          patch.mutate({ selection_policy: { mode, minNet: Number(minNet), margin: Number(margin) } });
        }}
      >
        <Field
          label="Mode"
          htmlFor="p-mode"
          hint={mode === 'auto' ? 'The best-rated variant is selected automatically once it clears the thresholds below.' : 'Nothing is selected until a maintainer picks a winner.'}
        >
          <Select id="p-mode" value={mode} onChange={(e) => setMode(e.target.value as 'auto' | 'manual')}>
            <option value="auto">Automatic (votes decide)</option>
            <option value="manual">Manual (maintainers decide)</option>
          </Select>
        </Field>
        {mode === 'auto' && (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Minimum net votes" htmlFor="p-net" hint="Up minus down votes the leader needs.">
              <Input id="p-net" type="number" min={0} max={50} value={minNet} onChange={(e) => setMinNet(e.target.value)} />
            </Field>
            <Field label="Lead margin" htmlFor="p-margin" hint="Rating lead (0 to 1) over the runner-up. Prevents flip-flopping.">
              <Input id="p-margin" type="number" min={0} max={1} step={0.01} value={margin} onChange={(e) => setMargin(e.target.value)} />
            </Field>
          </div>
        )}
        <p className="rounded-lg bg-surface-2 p-3 text-xs text-muted">Saving re-evaluates every string of this language. Locked strings and manual picks are kept.</p>
        <Button type="submit" variant="primary" loading={patch.isPending}>
          Save policy
        </Button>
      </form>
    </Panel>
  );
}

export function StyleTab({ language }: TabProps) {
  const patch = useLanguagePatch(language);
  const [text, setText] = useState(language.style_guide);
  return (
    <Panel title="Style guide" description="Shown to translators next to every string. Describe tone, formality, naming rules and how to handle puns.">
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          patch.mutate({ style_guide: text });
        }}
      >
        <Textarea aria-label="Style guide" value={text} rows={14} maxLength={8000} onChange={(e) => setText(e.target.value)} />
        <div className="flex items-center justify-between">
          <span className="text-xs text-muted">{text.length}/8000</span>
          <Button type="submit" variant="primary" loading={patch.isPending}>
            Save style guide
          </Button>
        </div>
      </form>
    </Panel>
  );
}
