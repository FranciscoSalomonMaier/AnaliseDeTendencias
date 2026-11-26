declare module 'multer' {
  export function diskStorage(options: {
    destination:
      | string
      | ((
          req: import('express').Request,
          file: { originalname: string },
          callback: (error: Error | null, path: string) => void,
        ) => void);
    filename: (
      req: import('express').Request & { remixUploadPath?: string },
      file: { originalname: string; mimetype: string },
      callback: (error: Error | null, name: string) => void,
    ) => void;
  }): object;
}
