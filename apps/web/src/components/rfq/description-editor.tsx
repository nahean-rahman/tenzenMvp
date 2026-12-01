"use client";
// Lazy island (carry-over C2): the rich-text editor is loaded only when the Product step renders it.
import { RichTextEditor } from "@tenzen/ui";

export default function DescriptionEditor({
  value,
  onChange,
  onBlur,
  invalid,
}: {
  value: string;
  onChange: (html: string) => void;
  onBlur: () => void;
  invalid: boolean;
}) {
  return (
    <div data-testid="rfq-description">
      <RichTextEditor
        value={value}
        onChange={onChange}
        onBlur={onBlur}
        invalid={invalid}
        minHeight={160}
      />
    </div>
  );
}
