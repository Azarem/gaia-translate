import { adminClient, userClient } from '../_shared/clients.ts';
import { handle } from './handler.ts';

Deno.serve((req) =>
  handle(req, {
    getUser: async (r) => {
      const { data } = await userClient(r).auth.getUser();
      return data.user ? { id: data.user.id } : null;
    },
    anonymize: async (id) => (await adminClient().rpc('anonymize_user', { p_user: id })).error?.message ?? null,
    deleteAuthUser: async (id) => (await adminClient().auth.admin.deleteUser(id)).error?.message ?? null,
  }),
);
