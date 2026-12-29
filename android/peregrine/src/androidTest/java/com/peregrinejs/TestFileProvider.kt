package com.peregrinejs

import android.content.ContentProvider
import android.content.ContentValues
import android.database.Cursor
import android.database.MatrixCursor
import android.net.Uri
import android.os.ParcelFileDescriptor
import android.provider.OpenableColumns
import java.io.File

/** Shares the files in the cache folder, like a picker app shares what the user picked. */
class TestFileProvider : ContentProvider() {
    companion object {
        fun uri(file: File): Uri = Uri.parse("content://com.peregrinejs.test.files/${file.name}")
    }

    private fun file(uri: Uri) = File(context!!.cacheDir, uri.lastPathSegment!!)

    override fun onCreate() = true

    override fun openFile(uri: Uri, mode: String): ParcelFileDescriptor =
        ParcelFileDescriptor.open(file(uri), ParcelFileDescriptor.MODE_READ_ONLY)

    override fun query(
        uri: Uri,
        projection: Array<String>?,
        selection: String?,
        selectionArgs: Array<String>?,
        sortOrder: String?,
    ): Cursor {
        val values = mapOf(OpenableColumns.DISPLAY_NAME to file(uri).name, OpenableColumns.SIZE to file(uri).length())
        val columns = projection ?: values.keys.toTypedArray()

        return MatrixCursor(columns).apply { addRow(columns.map { values[it] }) }
    }

    override fun getType(uri: Uri) = "text/plain"
    override fun insert(uri: Uri, values: ContentValues?) = throw UnsupportedOperationException()
    override fun delete(uri: Uri, selection: String?, selectionArgs: Array<String>?) =
        throw UnsupportedOperationException()
    override fun update(uri: Uri, values: ContentValues?, selection: String?, selectionArgs: Array<String>?) =
        throw UnsupportedOperationException()
}
