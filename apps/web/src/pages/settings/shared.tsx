import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { api } from '@/lib/api.ts';
import { isConflict } from '@/lib/errors.ts';
import type { Language } from '@/lib/types.ts';
import type { Permissions } from '@/workspace/context.tsx';
import { useToast } from '@/ui/toast.tsx';

export interface TabProps {
  language: Language;
  perms: Permissions;
  game: string;
}

export function Panel({ title, description, children }: { title: string; description?: ReactNode; children: ReactNode }) {
  return (
    <section className="rounded-xl border border-line bg-surface p-5 shadow-sm">
      <h2 className="text-lg font-semibold">{title}</h2>
      {description && <p className="mb-4 mt-0.5 text-sm text-muted">{description}</p>}
      <div className={description ? '' : 'mt-4'}>{children}</div>
    </section>
  );
}

/** Saves a partial language patch with optimistic concurrency (the row version) and refreshes the language everywhere. */
export function useLanguagePatch(language: Language, success = 'Saved.') {
  const qc = useQueryClient();
  const toast = useToast();
  return useMutation({
    mutationFn: (patch: Record<string, unknown>) => api.updateLanguage(language.id, patch, language.version),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['language'] });
      await qc.invalidateQueries({ queryKey: ['languages'] });
      toast.show(success, 'success');
    },
    onError: async (e) => {
      toast.error(e);
      if (isConflict(e)) await qc.invalidateQueries({ queryKey: ['language'] });
    },
  });
}
