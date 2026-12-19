import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { api } from '@/lib/api.ts';
import type { LanguageStatus, Visibility } from '@/lib/types.ts';
import { Button, Field, Input, Select, Textarea } from '@/ui/primitives.tsx';
import { Panel, useLanguagePatch, type TabProps } from './shared.tsx';

const STATUS_HELP: Record<LanguageStatus, string> = {
  draft: 'Only the team sees it in lists. Good while you are setting things up.',
  active: 'Open for variants and votes.',
  frozen: 'Voting stays open, but no new variants or edits. Use it while a publish is under review.',
  archived: 'Read-only and hidden from lists.',
};
const VISIBILITY_HELP: Record<Visibility, string> = {
  private: 'Only members can see it.',
  unlisted: 'Anyone with the link can see and contribute; it is not listed.',
  public: 'Listed for everyone.',
};

export function GeneralTab({ language, perms, game }: TabProps) {
  const patch = useLanguagePatch(language);
  const [name, setName] = useState(language.name);
  const [nativeName, setNativeName] = useState(language.native_name ?? '');
  const [description, setDescription] = useState(language.description);
  const [fallback, setFallback] = useState(language.fallback_language_id ?? '');
  const [visibility, setVisibility] = useState<Visibility>(language.visibility);
  const [status, setStatus] = useState<LanguageStatus>(language.status);
  const others = useQuery({ queryKey: ['languages', game, null], queryFn: () => api.languages(game), enabled: perms.isOwner });

  const owner = perms.isOwner || perms.role === null; // admins have no role but can manage everything
  return (
    <div className="space-y-4">
      <Panel title="Basics">
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            patch.mutate({ name, native_name: nativeName, description });
          }}
        >
          <Field label="Name" htmlFor="g-name">
            <Input id="g-name" value={name} minLength={2} maxLength={60} required onChange={(e) => setName(e.target.value)} />
          </Field>
          <Field label="Native name" htmlFor="g-native">
            <Input id="g-native" value={nativeName} maxLength={60} onChange={(e) => setNativeName(e.target.value)} />
          </Field>
          <Field label="Description" htmlFor="g-desc">
            <Textarea id="g-desc" value={description} rows={3} maxLength={500} onChange={(e) => setDescription(e.target.value)} />
          </Field>
          <Field label="Code" htmlFor="g-code" hint="The code cannot be changed after creation.">
            <Input id="g-code" value={language.code} disabled className="font-mono" />
          </Field>
          <Button type="submit" variant="primary" loading={patch.isPending}>
            Save
          </Button>
        </form>
      </Panel>

      {owner && (
        <Panel title="Availability" description="Only the owner can change these.">
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              patch.mutate({ visibility, status, fallback_language_id: fallback || '' });
            }}
          >
            <Field label="Visibility" htmlFor="g-vis" hint={VISIBILITY_HELP[visibility]}>
              <Select id="g-vis" value={visibility} onChange={(e) => setVisibility(e.target.value as Visibility)}>
                <option value="private">Private</option>
                <option value="unlisted">Unlisted</option>
                <option value="public">Public</option>
              </Select>
            </Field>
            <Field label="Status" htmlFor="g-status" hint={STATUS_HELP[status]}>
              <Select id="g-status" value={status} onChange={(e) => setStatus(e.target.value as LanguageStatus)}>
                <option value="draft">Draft</option>
                <option value="active">Active</option>
                <option value="frozen">Frozen</option>
                <option value="archived">Archived</option>
              </Select>
            </Field>
            <Field label="Fallback language" htmlFor="g-fb" hint="Shown as a reference when this language has no text yet.">
              <Select id="g-fb" value={fallback} onChange={(e) => setFallback(e.target.value)}>
                <option value="">None</option>
                {others.data
                  ?.filter((l) => l.id !== language.id)
                  .map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.name}
                    </option>
                  ))}
              </Select>
            </Field>
            <Button type="submit" variant="primary" loading={patch.isPending}>
              Save
            </Button>
          </form>
        </Panel>
      )}
    </div>
  );
}
