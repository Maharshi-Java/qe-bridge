// One instance per expanded scenario. A group represents potentially shared
// mutable storage, including embedded references inside request objects.
export class DataFlow {
  private groups = new Map<string, Set<string>>();
  private reads = new Set<Set<string>>();
  private pending = new Set<Set<string>>();

  beginStep() { this.reads.clear(); }
  read(name:string) {
    const group=this.groups.get(name);
    if(group) this.reads.add(group);
  }

  bind(name:string, mutable=true) {
    this.forget(name);
    if(!mutable) return;
    let group=new Set<string>();
    // Rebinding detaches the name, never the other references to its old value.
    for(const source of this.reads) {
      if(source.size>group.size) group=source;
    }
    for(const source of this.reads) {
      if(source===group) continue;
      if(this.pending.delete(source)) this.pending.add(group);
      for(const alias of source) {
        group.add(alias);
        this.groups.set(alias,group);
      }
    }
    group.add(name);
    this.groups.set(name,group);
  }

  forget(name:string) {
    this.groups.get(name)?.delete(name);
    this.groups.delete(name);
  }

  stage() {
    for(const group of this.reads) this.pending.add(group);
  }
  finishRequest() { this.pending.clear(); }

  mutation(name:string) {
    const group=this.groups.get(name);
    return {names:group ? [...group] : [name], staged:!!group && this.pending.has(group)};
  }
}
