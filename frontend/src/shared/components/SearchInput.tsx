interface SearchInputProps {
  label: string;
  value: string;
  placeholder?: string;
  onChange: (value: string) => void;
  name?: string;
}

export function SearchInput({
  label,
  value,
  placeholder = "Nhập từ khóa...",
  onChange,
  name = "search"
}: SearchInputProps) {
  return (
    <label className="admin-search-input">
      <span>{label}</span>
      <input
        type="search"
        name={name}
        value={value}
        placeholder={placeholder}
        onChange={(event) => onChange(event.currentTarget.value)}
      />
    </label>
  );
}
