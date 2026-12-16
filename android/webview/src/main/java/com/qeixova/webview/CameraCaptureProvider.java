package com.qeixova.webview;

import android.content.ContentProvider;
import android.content.ContentValues;
import android.database.Cursor;
import android.net.Uri;
import android.os.Environment;
import android.os.ParcelFileDescriptor;

import java.io.File;
import java.io.FileNotFoundException;
import java.io.IOException;

public final class CameraCaptureProvider extends ContentProvider {
    @Override
    public boolean onCreate() {
        return true;
    }

    @Override
    public ParcelFileDescriptor openFile(Uri uri, String mode) throws FileNotFoundException {
        File pictures = getContext().getExternalFilesDir(Environment.DIRECTORY_PICTURES);
        if (pictures == null || uri.getLastPathSegment() == null) throw new FileNotFoundException("Photo destination missing");
        try {
            File root = pictures.getCanonicalFile();
            File photo = new File(root, uri.getLastPathSegment()).getCanonicalFile();
            if (!root.equals(photo.getParentFile()) || !photo.isFile()) throw new FileNotFoundException("Invalid photo destination");
            return ParcelFileDescriptor.open(photo, ParcelFileDescriptor.parseMode(mode));
        } catch (IOException error) {
            throw new FileNotFoundException(error.getMessage());
        }
    }

    @Override
    public String getType(Uri uri) {
        return "image/jpeg";
    }

    @Override
    public Cursor query(Uri uri, String[] projection, String selection, String[] selectionArgs, String sortOrder) {
        return null;
    }

    @Override
    public Uri insert(Uri uri, ContentValues values) {
        throw new UnsupportedOperationException("Read-only camera destination");
    }

    @Override
    public int delete(Uri uri, String selection, String[] selectionArgs) {
        return 0;
    }

    @Override
    public int update(Uri uri, ContentValues values, String selection, String[] selectionArgs) {
        throw new UnsupportedOperationException("Read-only camera destination");
    }
}
