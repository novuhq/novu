import { existsSync, promises } from 'node:fs';
import { format } from 'date-fns';

const backupFolder = `${__dirname}/backups`;

/** Writes `obj` as JSON under backups/`folder`, and throws when it can't: for scripts that must not go on without it. */
export async function writeJsonBackup<T>(folder: string, fileName: string, obj: T) {
  const fullFolderPath = `${backupFolder}/${folder}`;
  if (!existsSync(fullFolderPath)) {
    await promises.mkdir(fullFolderPath, { recursive: true });
  }

  const dateString = format(new Date(), 'yyyy-MM-dd:HH:mm:ss:SSS');
  const fullFileName = `${dateString}_${fileName}`;
  await promises.writeFile(`${fullFolderPath}/${fullFileName}.json`, JSON.stringify(obj));
  console.log(`The backup JSON was written to file ${fullFileName}`);
}

export async function makeJsonBackup<T>(folder: string, fileName: string, obj: T) {
  try {
    await writeJsonBackup(folder, fileName, obj);
  } catch (e) {
    console.error('Error writing backup JSON to file:', e);
  }
}
