interface TextInputProps {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  type?: "text" | "url"; // "url" gives phones a keyboard with a slash
  placeholder?: string;
  errorId?: string; // the id of the message that explains what is wrong, if any
}

export function TextInput({
  id,
  label,
  value,
  onChange,
  type = "text",
  placeholder,
  errorId,
}: TextInputProps) {
  return (
    <div className="flex min-w-0 flex-[1_1_300px] flex-col gap-3">
      <label htmlFor={id} className="font-medium">
        {label}
      </label>
      <input
        id={id}
        type={type}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        aria-invalid={errorId !== undefined}
        aria-describedby={errorId}
        className="h-14 w-full rounded-lg border border-input-border bg-surface px-4.5 font-mono"
      />
    </div>
  );
}
