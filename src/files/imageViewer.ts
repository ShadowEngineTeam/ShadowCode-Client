import { getService, type IEditorGroup, IFileService } from '@codingame/monaco-vscode-api';
import { DisposableStore, type IDisposable } from '@codingame/monaco-vscode-api/vscode/vs/base/common/lifecycle';
import type { URI } from '@codingame/monaco-vscode-api/vscode/vs/base/common/uri';
import type { EditorInput } from '@codingame/monaco-vscode-api/vscode/vs/workbench/common/editor/editorInput';
import { RegisteredEditorPriority } from '@codingame/monaco-vscode-api/vscode/vs/workbench/services/editor/common/editorResolverService';
import { registerEditor, registerEditorPane, SimpleEditorInput, SimpleEditorPane } from '@codingame/monaco-vscode-api/service-override/tools/views';
import './imageViewer.css';

const ID:string = 'shadow.imageViewer';
const PRIORITY:RegisteredEditorPriority = RegisteredEditorPriority.exclusive;

const MIME_TYPES:Record<string, string> = {
	png: 'image/png',
	jpg: 'image/jpeg',
	jpeg: 'image/jpeg',
	gif: 'image/gif',
	bmp: 'image/bmp',
	webp: 'image/webp',
	ico: 'image/x-icon'
};

class ImageInput extends SimpleEditorInput
{
	public constructor(public readonly file:URI)
	{
		super(file);
		this.setName(file.path.split('/').at(-1)!);
	}

	public override get typeId():string
	{
		return ID;
	}

	public override get editorId():string
	{
		return ID;
	}

	public override matches(other:unknown):boolean
	{
		return other instanceof ImageInput && other.file.toString() === this.file.toString();
	}
}

class ImagePane extends SimpleEditorPane
{
	private readonly image:HTMLImageElement = document.createElement('img');
	private readonly info:HTMLSpanElement = document.createElement('span');

	public constructor(group:IEditorGroup)
	{
		super(ID, group);
	}

	public override initialize():HTMLElement
	{
		const viewer:HTMLDivElement = document.createElement('div');
		viewer.className = 'shadow-image-viewer';
		viewer.append(this.image, this.info);

		this.image.onclick = () =>
		{
			viewer.classList.toggle('actual-size');
			this.scrollbar?.scanDomNode();
		};

		return viewer;
	}

	public override async renderInput(input:EditorInput):Promise<IDisposable>
	{
		const {file} = input as ImageInput;
		const files:IFileService = await getService(IFileService);
		const disposables:DisposableStore = new DisposableStore();
		let url:string = '';

		const load:()=>Promise<void> = async () =>
		{
			const extension:string = file.path.split('.').at(-1)!.toLowerCase();
			const content:Uint8Array = (await files.readFile(file)).value.buffer;
			if (disposables.isDisposed)
				return;

			URL.revokeObjectURL(url);
			url = URL.createObjectURL(new Blob([content as Uint8Array<ArrayBuffer>], {type: MIME_TYPES[extension]}));
			this.image.src = url;

			try
			{
				await this.image.decode();
				this.info.textContent = `${this.image.naturalWidth} x ${this.image.naturalHeight}, ${(content.length / 1024).toFixed(1)} KB`;
			}
			catch
			{
				this.info.textContent = 'This image could not be shown.';
			}
			this.scrollbar?.scanDomNode();
		};

		disposables.add({dispose: () => URL.revokeObjectURL(url)});
		disposables.add(files.onDidFilesChange((event) =>
		{
			if (event.contains(file) && !event.contains(file, 2))
				load();
		}));
		await load();

		return disposables;
	}
}

export function registerImageViewer():void
{
	registerEditorPane(ID, 'Image Viewer', ImagePane, [ImageInput]);
	registerEditor(
		`*.{${Object.keys(MIME_TYPES).join(',')}}`,
		{id: ID, label: 'Image Viewer', priority: {editor: PRIORITY, diff: PRIORITY, merge: PRIORITY}},
		{singlePerResource: true},
		{createEditorInput: ({resource}) => ({editor: new ImageInput(resource)})}
	);
}
