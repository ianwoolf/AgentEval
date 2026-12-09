import {useEffect, useState} from 'react';
import {executionApi, executionPages} from './remote';
import {Field, Pill, Select} from './ui';

export const targetLabels = {guardrail: 'Guardrail', agent: 'Agent', workflow: 'Workflow'} as const;
export type TargetType = keyof typeof targetLabels;
export type TypeFilter = TargetType | 'all';
export type TypeResource = 'benchmarks' | 'evaluators';
export type TypeTag = {resource: TypeResource; resource_id: string; revision?: string; target_type: TargetType};

export const resourceType = (tags: TypeTag[], resource: TypeResource, id: string): TargetType =>
  tags.find(tag => tag.resource === resource && tag.resource_id === id)?.target_type ?? 'guardrail';

export function useTargetTypes(project: string, editable = false) {
  const [tags, setTags] = useState<TypeTag[]>([]);
  const [ready, setReady] = useState(!editable);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    setTags([]);
    setReady(!editable);
    setError('');
    void executionPages<TypeTag>(project, 'agent-v2/target-types').then(items => {
      if (active) {setTags(items); setReady(true);}
    }).catch((failure: Error) => {
      if (active && editable) setError(failure.message);
    }); // v1 pages also work against servers without Agent v2.
    return () => {active = false;};
  }, [project, editable]);

  async function saveType(resource: TypeResource, id: string, type: TargetType) {
    const previous = tags.find(tag => tag.resource === resource && tag.resource_id === id);
    if ((previous?.target_type ?? 'guardrail') === type) return;
    const tag = await executionApi<TypeTag>(project, `agent-v2/target-types/${resource}/${encodeURIComponent(id)}`, {
      method: 'POST', headers: {'Content-Type':'application/json'},
      body: JSON.stringify({target_type: type, revision: previous?.revision}),
    });
    setTags(items => [...items.filter(item => item.resource !== resource || item.resource_id !== id), tag]);
  }

  return {tags, ready, error, saveType};
}

export function TargetTypeFilter({value, onChange, types = ['guardrail','agent','workflow'], className = 'w-48'}:
  {value: TypeFilter; onChange(value: TypeFilter): void; types?: TargetType[]; className?: string}) {
  return <Select aria-label="Filter by target type" className={className} value={value} onChange={event => onChange(event.target.value as TypeFilter)}>
    <option value="all">All target types</option>
    {types.map(type => <option key={type} value={type}>{targetLabels[type]}</option>)}
  </Select>;
}

export function TargetTypeBadge({type}: {type: TargetType}) {
  return <Pill>{targetLabels[type]}</Pill>;
}

export function TargetTypeSelect({value, onChange, types = ['guardrail','agent','workflow']}:
  {value: TargetType; onChange?(type: TargetType): void; types?: TargetType[]}) {
  const options = onChange ? types : [value];
  return <Field label="Target type"><Select value={value} disabled={!onChange} className={onChange ? '' : 'disabled:bg-muted disabled:text-muted-foreground disabled:cursor-not-allowed'}
    onChange={event => onChange?.(event.target.value as TargetType)}>
    {options.map(type => <option key={type} value={type}>{targetLabels[type]}</option>)}
  </Select></Field>;
}
