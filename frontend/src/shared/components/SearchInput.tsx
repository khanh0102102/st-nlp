interface SearchInputProps {
  label: string;
  value: string;
  placeholder?: string;
  onChange: (value: string) => void;
  name?: string;
  maxLength?: number;
}

export function SearchInput({
  label,
  value,
  placeholder = "Nhập từ khóa...",
  onChange,
  name = "search",
  maxLength
}: SearchInputProps) {
  return (
    <label className="admin-search-input">
      <span>{label}</span>
      <input
        type="search"
        name={name}
        maxLength={maxLength}
        value={value}
        placeholder={placeholder}
        onChange={(event) => onChange(event.currentTarget.value)}
      />
    </label>
  );
}
