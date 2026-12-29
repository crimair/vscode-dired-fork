'use strict';

import * as fs from 'fs';
import * as path from 'path';
import { pathToFileURL } from 'url';

import createMode = require('stat-mode');
import * as vscode from 'vscode';

import DiredProvider from './provider';
import { IDResolver } from './idResolver';

export enum SortOrder {
    Alphabetical,
    Mtime,
    Ext,
    Size
}

export default class FileItem {

    constructor(
        private _dirname: string,
        private _filename: string,
        public stat: fs.Stats | null, // Make stat public and nullable
        private _isDirectory: boolean = false,
        private _isFile: boolean = true,
        private _username: string | undefined = undefined,
        private _groupname: string | undefined = undefined,
        private _size: number = 0,
        private _month: number = 0,
        private _day: number = 0,
        private _hour: number = 0,
        private _min: number = 0,
        private _modeStr: string | undefined = undefined,
        private _year: number = 1970,
        private _selected: boolean = false) {}

    static _resolver = new IDResolver();

    public static create(dir: string, filename: string, stats: fs.Stats) {
        const mode = createMode(stats);
        return new FileItem(
            dir,
            filename,
            stats, // Pass stats to constructor
            mode.isDirectory(),
            mode.isFile(),
            FileItem._resolver.username(stats.uid),
            FileItem._resolver.groupname(stats.gid),
            stats.size,
            stats.mtime.getMonth()+1,
            stats.mtime.getDate(),
            stats.mtime.getHours(),
            stats.mtime.getMinutes(),
            mode.toString(),
            stats.mtime.getFullYear(),
            false);
    }

    select(value : boolean) {
        this._selected = value;
    }

    get isSelected(): boolean {
        return this._selected;
    }

    get path(): string {
        return path.join(this._dirname, this._filename);
    }
    get fileName(): string {
        return this._filename;
    }

    public line(): string {
        const u = (this._username + "        ").substring(0, 8);
        const g = (this._groupname + "        ").substring(0, 8);
        const size = this.pad(this._size, 8, " ");
        const month = this.pad(this._month, 2, "0");
        const day = this.pad(this._day, 2, "0");
        const hour = this.pad(this._hour, 2, "0");
        const min = this.pad(this._min, 2, "0");
        const mark = this._selected ? '*' : ' ';
        const timestamp = this._year === new Date().getFullYear() ? `${hour}:${min}` : ` ${this._year}`;
        return `${mark} ${this._modeStr} ${u} ${g} ${size} ${month} ${day} ${timestamp} ${this._filename}`;
    }

    get isNavigationEntry(): boolean {
        return this.fileName === '.' || this.fileName === '..';
    }

    public static parseLine(dir: string, line: string): FileItem {
        // Size has a minimum width of eight. Consume exactly one separator before the filename.
        const fields = /^([ *]) (.{10}) (.{8}) (.{8}) +(\d+) (\d{2}) (\d{2}) (?:(\d{2}):(\d{2})| (-?\d+)) (.+)$/.exec(line);
        if (!fields) {
            throw new Error(`Invalid Dired entry: ${line}`);
        }
        const [, mark, modeStr, user, group, bytes, mm, dd, hh, minutes, yyyy, filename] = fields;
        if (path.basename(filename) !== filename) {
            throw new Error(`Invalid filename: ${filename}`);
        }
        const username = user.trim();
        const groupname = group.trim();
        const size = Number(bytes);
        const month = Number(mm);
        const day = Number(dd);
        const hour = Number(hh || 0);
        const min = Number(minutes || 0);
        const year = yyyy === undefined ? new Date().getFullYear() : Number(yyyy);
        const isDirectory = modeStr[0] === 'd';
        const isFile = modeStr[0] === '-';
        const isSelected = mark === '*';

        return new FileItem(
            dir,
            filename,
            null, // stat is not available here
            isDirectory,
            isFile,
            username || undefined,
            groupname || undefined,
            size,
            month,
            day,
            hour,
            min,
            modeStr,
            year,
            isSelected);
    }

    public get uri(): vscode.Uri | undefined {
        const p = path.join(this._dirname, this._filename);
        if (this._isDirectory) {
            return vscode.Uri.parse(`${DiredProvider.scheme}://${p}`);
        } else if (this._isFile) {
            const u = pathToFileURL(p);
            return vscode.Uri.parse(u.href);
        }
        return undefined;
    }

    pad(num:number, size:number, p: string): string {
        let s = num+"";
        while (s.length < size) s = p + s;
        return s;
    }
}