-- Two original Robotrek strings are genuinely empty (`string_01E741`, `string_04F61A`).
-- The table has to accept them so the base languages can hold the whole ROM. User submissions are still
-- rejected by validate_variant_text, which returns 'empty' for blank text.
alter table public.variants drop constraint variants_text_check;
alter table public.variants add constraint variants_text_check check (char_length(text) <= 4000);
