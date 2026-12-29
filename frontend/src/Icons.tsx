const paths = {
  upload: 'M12 16V3m-5 5 5-5 5 5M4 14v5a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-5',
  download: 'M12 3v13m-5-5 5 5 5-5M4 15v4a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-4',
  copy: 'M9 8h10a1 1 0 0 1 1 1v11H9zM15 5V3H4v12h2',
  arrow: 'M3 12h17m-6-6 6 6-6 6',
  edit: 'm4 16 12-12 4 4L8 20H4zm10-10 4 4',
  file: 'M5 3h9l5 5v13H5zM14 3v6h5M8 13h8m-8 4h5',
  check: 'm4 12 5 5L20 6',
  parse: 'M7 4H4v16h3M17 4h3v16h-3M8 12l3 3 5-6',
  close: 'M6 6l12 12M6 18 18 6',
  ai: 'm10 4 2.3 6.7L19 13l-6.7 2.3L10 22l-2.3-6.7L1 13l6.7-2.3ZM19 1v6m-3-3h6',
  lock: 'M5 10h14v11H5ZM8 10V7a4 4 0 1 1 8 0v3M12 14v3',
  run: 'M5 12h14m-6-6 6 6-6 6',
  code: 'M7 7l-5 5 5 5m10-10 5 5-5 5M14 4l-4 16',
};

export function Icon({ name }: { name: keyof typeof paths }) {
  return <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"
    strokeLinecap="round" strokeLinejoin="round"><path d={paths[name]} /></svg>;
}

export function Brand() {
  return <div className="brand"><svg aria-hidden="true" viewBox="0 0 36 36">
    <rect width="36" height="36" rx="10" fill="#5747df"/>
    <path d="M7 25V11m22 0v14M4 21h28M7 12q11 14 22 0" fill="none" stroke="white" strokeWidth="2.3" strokeLinecap="round"/>
    <path d="M12 17v4m12-4v4" stroke="white" strokeWidth="1.8"/>
  </svg>QE Bridge</div>;
}
