import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { buildCodeTable, robotrekSettings } from '@gaia-translate/shared';
import { RawText } from './GameText.tsx';
import { Button, Dialog, Field, IconButton, Input, ProgressBar, TooltipProvider } from './primitives.tsx';

const table = buildCodeTable(robotrekSettings.codes);

describe('RawText', () => {
  it('shows control codes as chips and line breaks as a labelled mark', () => {
    render(<RawText raw="[DEF]Hello[N]world[END]" table={table} />);
    expect(screen.getByText('DEF')).toBeInTheDocument();
    expect(screen.getByText('END')).toBeInTheDocument();
    expect(screen.getByLabelText('new line')).toBeInTheDocument();
    expect(screen.getByText(/Hello/)).toBeInTheDocument();
  });
});

describe('primitives', () => {
  it('Button is a real button, not a submit button by default, and busy buttons are disabled', async () => {
    const onClick = vi.fn();
    const { rerender } = render(<Button onClick={onClick}>Save</Button>);
    const button = screen.getByRole('button', { name: 'Save' });
    expect(button).toHaveAttribute('type', 'button');
    await userEvent.click(button);
    expect(onClick).toHaveBeenCalledTimes(1);
    rerender(<Button loading onClick={onClick}>Save</Button>);
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
  });

  it('IconButton exposes its label to assistive technology', () => {
    render(
      <TooltipProvider>
        <IconButton label="Delete"><span aria-hidden>x</span></IconButton>
      </TooltipProvider>,
    );
    expect(screen.getByRole('button', { name: 'Delete' })).toBeInTheDocument();
  });

  it('Field associates its label and announces errors', () => {
    render(
      <Field label="Handle" htmlFor="h" error="Taken">
        <Input id="h" />
      </Field>,
    );
    expect(screen.getByLabelText('Handle')).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('Taken');
  });

  it('ProgressBar reports a clamped percentage', () => {
    render(<ProgressBar value={150} total={100} />);
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '100');
  });

  it('Dialog is labelled, closes with Escape and the close button', async () => {
    const onOpenChange = vi.fn();
    render(
      <Dialog open onOpenChange={onOpenChange} title="Sign in">
        <p>Body</p>
      </Dialog>,
    );
    expect(screen.getByRole('dialog', { name: 'Sign in' })).toBeInTheDocument();
    await userEvent.keyboard('{Escape}');
    expect(onOpenChange).toHaveBeenCalledWith(false);
    await userEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onOpenChange).toHaveBeenCalledTimes(2);
  });
});
