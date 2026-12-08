import * as vscode from 'vscode';


const isUrl = require('is-url');

enum leafType {
    bookname,
    chapter
}


export class DepNodeProvider implements vscode.TreeDataProvider<BookNode> {

    private _onDidChangeTreeData: vscode.EventEmitter<BookNode | undefined | null | void> = new vscode.EventEmitter<BookNode | undefined | null | void>();
    readonly onDidChangeTreeData: vscode.Event<BookNode | undefined | null | void> = this._onDidChangeTreeData.event;
    booklist: BookNode[] = [];
    public chapterlist: string[] = [];
    refresh(): void {
        this._onDidChangeTreeData.fire();
    }


    constructor() { }

    getTreeItem(element: BookNode): vscode.TreeItem {
        return element;
    }

    getChildren(element?: BookNode): Thenable<BookNode[]> {
        if (element) {
            // Return children of the element
            if (element.nodetype === leafType.bookname) {
                return this.getchapterlist(element.bookurl);
            }
            else {
                return Promise.resolve([]);
            }

        } else {
            // Return root elements for the tree
            return this.getbooklist();
        }
    }


    public async getbooklist(): Promise<BookNode[]> {
        let webServeUrl: string =
            vscode.workspace.getConfiguration().get("legado-fish-dev.webServeUrl") || "";
        webServeUrl = webServeUrl.replace(/^\s+|[\/\s]+$/, "");
        let getfullbookurl = `${webServeUrl}/getBookshelf`;
        console.log(getfullbookurl);
        let bookNodes: BookNode[] = [];
        if (isUrl(getfullbookurl)) {
            const blistdata = await fetchData(getfullbookurl);

            if (blistdata) {
                // console.log("Received data:", blistdata);
                if (blistdata.isSuccess) {
                    let booklist = blistdata.data;
                    console.log("Booklist:", booklist);

                    booklist.forEach((book: any) => {
                        let bookNode = new BookNode(book.name, vscode.TreeItemCollapsibleState.Collapsed, leafType.bookname, book.bookUrl);
                        bookNodes.push(bookNode);
                    });
                    return Promise.resolve(bookNodes);
                }

            }

            // return Promise.resolve([]);

        }
        return Promise.resolve([]);
    }

    public async getchapterlist(bookurl: string): Promise<BookNode[]> {
        let webServeUrl: string =
            vscode.workspace.getConfiguration().get("legado-fish-dev.webServeUrl") || "";
        webServeUrl = webServeUrl.replace(/^\s+|[\/\s]+$/, "");
        let getfullchapterurl = `${webServeUrl}/getChapterList?url=` + encodeURIComponent(bookurl);
        console.log(getfullchapterurl);
        let chapternodes: BookNode[] = [];
        if (isUrl(getfullchapterurl)) {
            const clistdata = await fetchData(getfullchapterurl);

            if (clistdata) {
                // console.log("Received data:", clistdata);
                if (clistdata.isSuccess) {
                    let chapterlist = clistdata.data;
                    console.log("Chapterlist:", chapterlist);

                    chapterlist.forEach((chapter: any) => {
                        let ChapterNode = new BookNode(chapter.title, vscode.TreeItemCollapsibleState.None, leafType.chapter, bookurl, chapter.index);
                        chapternodes.push(ChapterNode);
                    });
                    return Promise.resolve(chapternodes);
                }

            }

            // return Promise.resolve([]);

        }
        return Promise.resolve([]);
    }
}



export class BookNode extends vscode.TreeItem {
    // nodetype: leafType;
    children: BookNode[] = [];

    constructor(
        public readonly label: string,
        // private readonly version: string,

        public readonly collapsibleState: vscode.TreeItemCollapsibleState,

        public readonly nodetype: leafType,
        public readonly bookurl: string,
        public readonly index?: number,
        public readonly command?: vscode.Command
    ) {
        super(label, collapsibleState);
        this.nodetype = nodetype;
        this.bookurl = bookurl;
        this.index = index;
        if (this.nodetype === leafType.chapter) {
            this.command = {
                command: 'legado-fish-dev.showText', // 命令标识符
                title: 'showtext', // 仅描述性标题
                arguments: [this] // 可选，传递当前节点或其他参数
            };
        }
        // this.tooltip = `${this.label}-${this.version}`;
        // this.description = this.version;
    }
}


async function fetchData(url: string): Promise<any> {
    try {
        const response = await fetch(url);
        if (!response.ok) {
            throw new Error(`HTTP error! status: ${response.status}`);
        }
        return await response.json();  // 解析 JSON 数据并返回
    } catch (error) {
        console.error('Error fetching data:', error);
        throw error;  // 重新抛出错误以便调用者可以捕获
    }
}


export class BookTextViewProvider implements vscode.WebviewViewProvider {

    private _view?: vscode.WebviewView;
    private _lable: string = '';
    private _bookurl: string = '';
    private _index: number = 0;
    private _lablelist: string[] = [];
    private _lastHtml?: string;          // 最近一次渲染的章节页面，用于面板重建时快速恢复
    private _lastScrollTop: number = 0;  // 最近一次上报的滚动位置
    private _renderSeq: number = 0;      // 渲染序号，避免并发渲染时旧结果覆盖新结果
    private _saveTimer?: NodeJS.Timeout; // 进度落盘的防抖定时器
    private readonly _stateKey = 'legado-fish-dev.readingState';

    constructor(
        private readonly _extensionUri: vscode.Uri,
        private readonly _context: vscode.ExtensionContext,
    ) { }


    public resolveWebviewView(
        webviewView: vscode.WebviewView,
        context: vscode.WebviewViewResolveContext,
        _token: vscode.CancellationToken,
    ) {
        this._view = webviewView;
        webviewView.webview.options = {
            // Allow scripts in the webview
            enableScripts: true,

            localResourceRoots: [
                this._extensionUri
            ]
        };

        webviewView.onDidDispose(() => {
            this._view = undefined;
        });
        webviewView.webview.onDidReceiveMessage(
            message => {
                switch (message.command) {
                    case 'nextpage':
                        void this.switchChapter(1);

                        return;
                    case 'prevpage':
                        void this.switchChapter(-1);

                        return;
                    case 'scrollpos':
                        // 只接受当前章节上报的滚动位置，避免旧页面的消息覆盖进度
                        if (typeof message.scrollTop === 'number' && message.index === this._index) {
                            this._lastScrollTop = message.scrollTop;
                            this.scheduleSaveState();
                        }
                        return;
                }
            }
        );

        if (this._bookurl && this._lastHtml) {
            // 面板被隐藏后 Webview 可能被销毁重建：以最近上报的滚动位置重渲染。
            // 位置恢复走 initialScroll，不依赖 getState 是否在销毁后仍保留
            void this.updatepage(this._lable, this._bookurl, this._index, this._lastScrollTop);
            return;
        }

        webviewView.webview.html = getWebviewhelloContent();

        // VSCode 重启后第一次打开面板：恢复上次退出时的章节与进度
        const saved = this._context.globalState.get<{ bookurl: string; index: number; label: string; scrollTop: number }>(this._stateKey);
        if (saved && saved.bookurl) {
            void this.restoreFrom(saved);
        }
    }

    public async update(chapternode: BookNode) {
        if (chapternode.index === undefined) {
            return;
        }
        const sameBook = this._bookurl === chapternode.bookurl;
        const sameChapter = sameBook && this._index === chapternode.index;

        if (sameChapter && this._lastHtml) {
            // 重复点击当前章节：书签语义，重放同一页面，位置由页面脚本找回
            if (this._view) {
                this._view.webview.html = this._lastHtml;
            }
            return;
        }

        // 换章节/换书属于导航：回到顶部；仅“同章节但页面尚未渲染”时沿用已记录位置
        const initialScroll = sameChapter ? this._lastScrollTop : 0;
        this._lable = chapternode.label;
        this._bookurl = chapternode.bookurl;
        this._index = chapternode.index;
        this._lastScrollTop = initialScroll;
        if (!sameBook || this._lablelist.length === 0) {
            // 换书或首次打开时刷新章节标题列表，保证「下一章」按钮可用
            this._lablelist = await getchapterlistlable(chapternode.bookurl).catch(() => []);
        }
        await this.updatepage(chapternode.label, chapternode.bookurl, chapternode.index, initialScroll);
    }

    public async updatepage(label: string, bookurl: string, index: number, initialScroll: number = 0) {
        const seq = ++this._renderSeq;
        // 渲染令牌：每次渲染唯一。页面脚本仅当 getState 中的 token 匹配（同一页面被重建）
        // 时才恢复旧位置，否则一律落到 initialScroll（导航=顶部，恢复=上次位置）
        const token = `r${seq}-${Date.now().toString(36)}`;
        const html = await getWebviewContent(label, bookurl, index, initialScroll, token);
        if (seq !== this._renderSeq) {
            return; // 等待网络请求期间已有更新的渲染
        }
        this._lastHtml = html;
        if (this._view) {
            this._view.webview.html = html;
        }
        this.saveStateNow();
    }

    // 「上一章/下一章」：切换章节属于导航，新页面一律从顶部开始
    private async switchChapter(delta: number) {
        if (!this._bookurl) {
            return;
        }
        const targetIndex = this._index + delta;
        if (targetIndex < 0) {
            // 第 0 章即是第一章，无需依赖章节列表即可判定边界
            vscode.window.showInformationMessage('已经是第一章了');
            return;
        }
        if (this._lablelist.length === 0) {
            // 章节列表缺失时按需补拉，避免按钮静默失效
            this._lablelist = await getchapterlistlable(this._bookurl).catch(() => []);
        }
        if (this._lablelist.length > 0 && targetIndex > this._lablelist.length - 1) {
            vscode.window.showInformationMessage('已经是最后一章了');
            return;
        }
        this._index = targetIndex;
        this._lable = this._lablelist[targetIndex] ?? `第 ${targetIndex + 1} 章`;
        this._lastScrollTop = 0;
        await this.updatepage(this._lable, this._bookurl, targetIndex, 0);
    }

    // 从持久化的进度恢复页面（VSCode 重启后的第一次打开）
    private async restoreFrom(saved: { bookurl: string; index: number; label: string; scrollTop: number }) {
        if (this._lablelist.length === 0) {
            this._lablelist = await getchapterlistlable(saved.bookurl).catch(() => []);
        }
        this._bookurl = saved.bookurl;
        this._index = saved.index;
        this._lable = saved.label || this._lablelist[saved.index] || '';
        this._lastScrollTop = saved.scrollTop || 0;
        await this.updatepage(this._lable, saved.bookurl, saved.index, this._lastScrollTop);
    }

    private scheduleSaveState() {
        if (this._saveTimer) {
            clearTimeout(this._saveTimer);
        }
        this._saveTimer = setTimeout(() => this.saveStateNow(), 500);
    }

    // 把当前阅读进度写入 globalState，重启 VSCode 后也能找回
    private saveStateNow() {
        if (!this._bookurl) {
            return;
        }
        void this._context.globalState.update(this._stateKey, {
            bookurl: this._bookurl,
            index: this._index,
            label: this._lable,
            scrollTop: this._lastScrollTop
        });
    }
}

async function getWebviewContent(label: string, bookurl: string, index: number, initialScroll: number = 0, token: string = '') {
    initialScroll = Math.max(0, Math.floor(initialScroll) || 0);

    let originalText = '';

    originalText = await getBookContent(bookurl, index);

    let replacedSpaces = originalText.replace(/\u3000/g, '&nbsp;');

    // 替换 \n 为 <br> 以在HTML中创建新的行
    let htmlContent = convertNewlinesToParagraphs(replacedSpaces);

    // 以 JSON 字面量注入，避免特殊字符破坏页面脚本
    const bookurlJs = JSON.stringify(bookurl);
    const initialScrollJs = String(initialScroll);
    const tokenJs = JSON.stringify(token);

    return `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>Hello World</title>
    <style>
    p {
        font-size: 14px; /* 所有段落的字体大小设置为18像素 */
        margin-bottom: 4px;
        margin-top: 4px;
    }
    .btn-bar {
        margin-top: 12px;
    }
    .btn-bar button {
        margin-right: 8px;
        padding: 2px 12px;
    }
    </style>
</head>
<body>

    <h1>${label}</h1>
    ${htmlContent}
    <div class="btn-bar">
        <button id="prevBtn">上一章</button>
        <button id="nextBtn">下一章</button>
    </div>
    <script>
        const vscode = acquireVsCodeApi();
        const CURRENT = { bookurl: ${bookurlJs}, index: ${index}, token: ${tokenJs} };
        const INITIAL = ${initialScrollJs};

        // 关键：禁用浏览器级滚动位置恢复。Webview 内容是宿主页面中的 iframe，
        // history.scrollRestoration 默认为 auto，iframe 换页时 Chromium 会在 load
        // 阶段按历史记录恢复旧偏移，覆盖脚本里更早执行的 scrollTo(0)，
        // 导致「下一章/切换章节」无法回到顶部。
        try { history.scrollRestoration = 'manual'; } catch (e) { }

        // 仅当 getState 的令牌与当前页面一致（=同一页面被重建，如面板隐藏后回归）
        // 才恢复旧滚动位置；令牌不匹配（导航到新章节/新页面）则使用插件显式传入的
        // initialScroll —— 下一章、切换章节为 0（回顶），重启恢复为上次位置。
        const saved = vscode.getState();
        const tokenMatched = !!(saved && saved.token === CURRENT.token && typeof saved.scrollTop === 'number');
        const target = tokenMatched ? saved.scrollTop : INITIAL;

        function topNow() {
            return window.scrollY || document.documentElement.scrollTop || 0;
        }
        function applyScroll() {
            window.scrollTo(0, target);
        }
        applyScroll();
        document.addEventListener('DOMContentLoaded', applyScroll);
        window.addEventListener('load', applyScroll);

        // 立即用当前页面令牌覆盖旧状态，杜绝残留状态在后续任何时点回渗
        vscode.setState({ token: CURRENT.token, scrollTop: target });

        // 诊断日志：在「Webview 开发者工具」控制台可见
        console.log('[legado-dev] render', { index: CURRENT.index, token: CURRENT.token, tokenMatched, target, initialScrollY: topNow() });

        // 强化定位窗口：最多 500ms（实测宿主在渲染后约 5ms 内重新应用旧偏移，
        // 500ms 已有约百倍余量）。用户一旦主动滚动（滚轮/触摸/按键）立即停止锚定，
        // 把控制权交还给用户，避免干扰正常阅读操作
        const t0 = Date.now();
        let userTookOver = false;
        const stopEnforce = () => { userTookOver = true; };
        window.addEventListener('wheel', stopEnforce, { passive: true });
        window.addEventListener('touchstart', stopEnforce, { passive: true });
        window.addEventListener('keydown', stopEnforce);
        (function enforce() {
            if (userTookOver) {
                console.log('[legado-dev] user takes over', { index: CURRENT.index, scrollY: topNow() });
                return;
            }
            if (Date.now() - t0 > 500) {
                console.log('[legado-dev] settled', { index: CURRENT.index, target, finalScrollY: topNow() });
                return;
            }
            if (Math.abs(topNow() - target) > 2) {
                window.scrollTo(0, target);
            }
            requestAnimationFrame(enforce);
        })();

        // 滚动停止后保存进度，切到终端等其他视图再切回也不会丢
        let saveTimer = null;
        function persistScroll() {
            const top = window.scrollY || document.documentElement.scrollTop || 0;
            vscode.setState({ token: CURRENT.token, scrollTop: top });
            vscode.postMessage({ command: 'scrollpos', index: CURRENT.index, scrollTop: top });
        }
        window.addEventListener('scroll', () => {
            if (saveTimer) { clearTimeout(saveTimer); }
            saveTimer = setTimeout(persistScroll, 150);
        });
        document.addEventListener('visibilitychange', () => {
            if (document.visibilityState === 'hidden' && saveTimer) {
                clearTimeout(saveTimer);
                saveTimer = null;
                persistScroll();
            }
        });

        document.getElementById('prevBtn').addEventListener('click', () => {
            vscode.postMessage({ command: 'prevpage' });
        });
        document.getElementById('nextBtn').addEventListener('click', () => {
            vscode.postMessage({ command: 'nextpage' });
        });
    </script>
</body>
</html>`;
}

function getWebviewhelloContent() {

    return `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>Hello World</title>
</head>
<body>
    <h1>hello world</h1>
    <p> legado <p>
</body>
</html>`;
}


async function getBookContent(bookurl: string, index: number): Promise<string> {
    let webServeUrl: string =
        vscode.workspace.getConfiguration().get("legado-fish-dev.webServeUrl") || "";
    webServeUrl = webServeUrl.replace(/^\s+|[\/\s]+$/, "");
    let getfulltexturl = `${webServeUrl}/getBookContent?url=` + encodeURIComponent(bookurl) + `&index=${index}`;
    console.log(getfulltexturl);
    if (isUrl(getfulltexturl)) {
        const textdata = await fetchData(getfulltexturl);

        if (textdata) {
            // console.log("Received data:", textdata);
            if (textdata.isSuccess) {
                let chapterlist = textdata.data;
                // console.log("Chapterlist:", chapterlist);
                return Promise.resolve(chapterlist);
            }

        }

        // return Promise.resolve('');

    }
    return Promise.resolve('');
}


function convertNewlinesToParagraphs(text: string): string {
    // 分割文本为行
    const lines = text.split('\n');
    // 过滤掉空行并将每一行包装在<p>标签中
    const paragraphs = lines.filter(line => line.trim() !== '').map(line => `<p>${line}</p>`);
    // 将所有段落合并成一个字符串
    return paragraphs.join('');
}

async function getchapterlistlable(bookurl: string): Promise<string[]> {
    let webServeUrl: string =
        vscode.workspace.getConfiguration().get("legado-fish-dev.webServeUrl") || "";
    webServeUrl = webServeUrl.replace(/^\s+|[\/\s]+$/, "");
    let getfullchapterurl = `${webServeUrl}/getChapterList?url=` + encodeURIComponent(bookurl);
    console.log(getfullchapterurl);
    let chapternodes: string[] = [];
    if (isUrl(getfullchapterurl)) {
        const clistdata = await fetchData(getfullchapterurl);

        if (clistdata) {
            // console.log("Received data:", clistdata);
            if (clistdata.isSuccess) {
                let chapterlist = clistdata.data;
                console.log("Chapterlist:", chapterlist);

                chapterlist.forEach((chapter: any) => {
                    let ChapterNode = chapter.title;
                    chapternodes.push(ChapterNode);
                });
                return Promise.resolve(chapternodes);
            }

        }

        // return Promise.resolve([]);

    }
    return Promise.resolve([]);
}
