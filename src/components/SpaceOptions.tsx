import type { Space } from "@/lib/types";

type SpaceOption = Pick<Space, "id" | "name">;

export function SpaceOptions({ spaces }: { spaces: SpaceOption[] }) {
  const standalone: SpaceOption[] = [];
  const groups = new Map<string, { label: string; spaces: SpaceOption[] }>();

  for (const space of spaces) {
    const repository = /^([\w.-]+)\s*\/\s*([\w.-]+(?:\s.+)?)$/.exec(
      space.name,
    );
    if (!repository) {
      standalone.push(space);
      continue;
    }

    const [, organization, project] = repository;
    const key = organization.toLowerCase();
    const group = groups.get(key) ?? { label: organization, spaces: [] };
    group.spaces.push({ id: space.id, name: project });
    groups.set(key, group);
  }

  function option(space: SpaceOption) {
    return (
      <option key={space.id} value={space.id}>
        {space.name}
      </option>
    );
  }

  return (
    <>
      {standalone.map(option)}
      {Array.from(groups, ([key, group]) => (
        <optgroup key={key} label={group.label}>
          {group.spaces.map(option)}
        </optgroup>
      ))}
    </>
  );
}
